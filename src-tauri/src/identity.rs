//! Persistent iroh SecretKey management.
//!
//! v1 inlines the secret-key persistence (the full meshly-core-common path
//! dep hit cargo metadata cache oddities in dev). The wire format is
//! identical to what `meshly-core-common::load_or_generate[_at]` writes —
//! 32 raw bytes on disk, atomic tmp+rename, 0o600 on Unix — so a future
//! binary built against meshly-core-common can read these files too.
//!
//! The NodeID derivation is currently a placeholder (`"pending-sidecar"`);
//! the real value comes from the sidecar binary's status.json. The Tauri
//! layer reads that file and overwrites `IdentityInfo.node_id` once the
//! sidecar is up — wired through the supervisor's `last_status` cache.

use std::path::{Path, PathBuf};

use anyhow::{anyhow, Context, Result};
use serde::Serialize;
use tauri::Manager;

const KEY_BYTES_LEN: usize = 32;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityInfo {
    pub node_id: String,
    pub identity_path: PathBuf,
}

#[derive(Clone)]
pub struct IdentityState {
    pub dir: PathBuf,
    pub key_path: PathBuf,
}

impl IdentityState {
    pub fn new(app: &tauri::AppHandle) -> Result<Self> {
        let dir = app
            .path()
            .app_config_dir()
            .context("resolve $APPCONFIG")?
            .join("meshly-core");
        std::fs::create_dir_all(&dir)
            .with_context(|| format!("create identity dir {}", dir.display()))?;
        let key_path = dir.join("identity.key");
        Ok(Self { dir, key_path })
    }

    /// Load (or generate on first run) the persistent secret key.
    pub fn ensure(&self) -> Result<IdentityInfo> {
        let bytes: [u8; KEY_BYTES_LEN] = match std::fs::read(&self.key_path) {
            Ok(b) if b.len() == KEY_BYTES_LEN => {
                let mut arr = [0u8; KEY_BYTES_LEN];
                arr.copy_from_slice(&b);
                arr
            }
            Ok(_) => {
                let arr = random_key_bytes();
                write_atomically(&self.key_path, &arr)?;
                arr
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let arr = random_key_bytes();
                write_atomically(&self.key_path, &arr)?;
                arr
            }
            Err(e) => {
                return Err(anyhow!(e)).with_context(|| format!("read {}", self.key_path.display()))
            }
        };

        Ok(IdentityInfo {
            node_id: node_id_zbase32(&bytes),
            identity_path: self.key_path.clone(),
        })
    }

    pub fn toml_path(&self) -> PathBuf {
        self.dir.join("client.toml")
    }

    pub fn status_path(&self) -> PathBuf {
        self.dir.join("status.json")
    }
}

fn random_key_bytes() -> [u8; KEY_BYTES_LEN] {
    use rand::RngCore;
    let mut bytes = [0u8; KEY_BYTES_LEN];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes
}

fn write_atomically(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_extension("key.tmp");
    std::fs::write(&tmp, bytes).with_context(|| format!("write {}", tmp.display()))?;
    std::fs::rename(&tmp, path).with_context(|| format!("rename → {}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// Placeholder NodeID derivation. Until iroh is linked into this crate,
/// we return a sentinel and let the supervisor's status.json tail fill
/// in the real value once the sidecar is up.
fn node_id_zbase32(_public_key: &[u8; KEY_BYTES_LEN]) -> String {
    String::from("pending-sidecar")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn random_key_bytes_are_32() {
        let k = random_key_bytes();
        assert_eq!(k.len(), 32);
    }

    #[test]
    fn identity_info_serializes_for_frontend() {
        let info = IdentityInfo {
            node_id: String::from("node-id"),
            identity_path: PathBuf::from("/tmp/identity.key"),
        };
        let value = serde_json::to_value(info).unwrap();

        assert_eq!(value["nodeId"], "node-id");
        assert_eq!(value["identityPath"], "/tmp/identity.key");
        assert!(value.get("node_id").is_none());
        assert!(value.get("identity_path").is_none());
    }

    #[test]
    fn ensure_creates_file_when_missing() {
        let dir = tempdir();
        let st = IdentityState {
            dir: dir.clone(),
            key_path: dir.join("identity.key"),
        };
        let info = st.ensure().unwrap();
        assert_eq!(info.identity_path, dir.join("identity.key"));
        assert!(dir.join("identity.key").exists());
        assert_eq!(std::fs::read(dir.join("identity.key")).unwrap().len(), 32);
    }

    fn tempdir() -> PathBuf {
        let p = std::env::temp_dir().join(format!("meshly-test-{}", rand::random::<u64>()));
        std::fs::create_dir_all(&p).unwrap();
        p
    }
}
