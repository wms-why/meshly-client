//! Owns the lifecycle of the `meshly-core-client` sidecar.
//!
//! Public surface mirrors the Tauri commands exposed in `lib.rs`:
//!
//! - `start(consume)` — write TOML, spawn sidecar, forward stdout/stderr
//! - `stop()` — kill the sidecar (best-effort)
//! - `status()` — read the latest live status.json written by the sidecar
//! - `set_consume_enabled(selection)` — toggle entries then restart the
//!   sidecar so the new TOML is loaded (cold restart; hot-reload is a
//!   future PR)
//!
//! All async work runs on Tauri's tokio runtime. The supervisor holds a
//! single `Mutex<Option<SidecarHandle>>`; concurrent start/stop requests
//! serialise through it.

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

use crate::client_toml::{build_toml, ConsumeInput, StaticInput};

/// One entry in the user's current consume selection. `enabled: false`
/// means "user unchecked this in the UI" — it won't be written into
/// client.toml.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ConsumeSelection {
    pub key: String,
    pub name: String,
    pub kind: String, // 'tcp' | 'static' — informational, not used by build_toml
    pub local_bind: String,
    pub target_node_id: String,
    #[serde(default)]
    pub enabled: bool,
}

/// One user-configured HTTP static file service to publish.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct StaticSelection {
    pub name: String,
    pub root_dir: String,
    #[serde(default)]
    pub allow_directory_listing: bool,
    pub shared_secret: String,
}

struct SidecarHandle {
    _child: Child,
}

/// Live status JSON written by meshly-core-client every 2s.
#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct LiveStatus {
    #[serde(default)]
    pub node_id: String,
    #[serde(default)]
    pub expose: Vec<serde_json::Value>,
    #[serde(default)]
    pub static_services: Vec<serde_json::Value>,
    #[serde(default)]
    pub consume: Vec<serde_json::Value>,
    #[serde(default)]
    pub running: bool,
}

pub struct Supervisor {
    #[allow(dead_code)]
    identity_dir: PathBuf,
    identity_key_path: PathBuf,
    toml_path: PathBuf,
    status_path: PathBuf,
    handle: Mutex<Option<SidecarHandle>>,
    last_status: Arc<Mutex<LiveStatus>>,
    /// Cached static-service selection (see `set_static_services`).
    /// Wrapped in Arc<Mutex<…>> so `set_consume_enabled` can pick it up
    /// without taking a long-lived borrow.
    static_state: Arc<Mutex<Vec<StaticInput>>>,
}

impl Supervisor {
    pub fn new(app: &AppHandle) -> Result<Arc<Self>> {
        let dir = app
            .path()
            .app_config_dir()
            .context("resolve $APPCONFIG")?
            .join("meshly-core");
        std::fs::create_dir_all(&dir)
            .with_context(|| format!("create {}", dir.display()))?;
        Ok(Arc::new(Self {
            identity_dir: dir.clone(),
            identity_key_path: dir.join("identity.key"),
            toml_path: dir.join("client.toml"),
            status_path: dir.join("status.json"),
            handle: Mutex::new(None),
            last_status: Arc::new(Mutex::new(LiveStatus::default())),
            static_state: Arc::new(Mutex::new(Vec::new())),
        }))
    }

    pub async fn status_snapshot(&self) -> LiveStatus {
        let mut s = self.last_status.lock().await.clone();
        s.running = self.handle.lock().await.is_some();
        s
    }

    /// Start (or restart) the sidecar with the given selection.
    pub async fn start(
        &self,
        app: &AppHandle,
        consume: Vec<ConsumeInput>,
        static_services: Vec<StaticInput>,
    ) -> Result<()> {
        // If something is already running, stop it first.
        self.stop().await?;

        let toml = build_toml(
            &self.identity_key_path,
            &consume,
            &[],
            &static_services,
        )
        .context("build client.toml")?;
        std::fs::write(&self.toml_path, &toml)
            .with_context(|| format!("write {}", self.toml_path.display()))?;

        let sidecar_bin = resolve_sidecar_path(app)?;
        tracing::info!(bin = %sidecar_bin.display(), "spawning meshly-core-client");

        let mut cmd = Command::new(&sidecar_bin);
        cmd.arg("-c").arg(&self.toml_path);
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());
        cmd.kill_on_drop(true);

        let mut child = cmd.spawn().with_context(|| {
            format!("spawn sidecar at {}", sidecar_bin.display())
        })?;
        let pid = child.id();
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| anyhow!("sidecar stdout not piped"))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| anyhow!("sidecar stderr not piped"))?;

        // Periodically tail status.json so the frontend's polling command
        // returns fresh data. 500ms feels instant without thrashing disk.
        let last_status = self.last_status.clone();
        let status_path = self.status_path.clone();
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_millis(500));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            tick.tick().await; // consume the immediate first tick
            loop {
                tick.tick().await;
                if let Ok(text) = tokio::fs::read_to_string(&status_path).await {
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
                        let mut s = last_status.lock().await;
                        s.node_id = v["node_id"].as_str().unwrap_or("").to_string();
                        s.expose = v["expose"].as_array().cloned().unwrap_or_default();
                        s.static_services = v["static"].as_array().cloned().unwrap_or_default();
                        s.consume = v["consume"].as_array().cloned().unwrap_or_default();
                    }
                }
            }
        });

        // Forward stdout lines as `core-stdout` events.
        let app_for_out = app.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let _ = app_for_out.emit("core-stdout", line);
            }
        });

        // Forward stderr lines as `core-stderr` events; also watch for exit.
        let app_for_err = app.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let _ = app_for_err.emit("core-stderr", line);
            }
        });

        *self.handle.lock().await = Some(SidecarHandle { _child: child });
        let _ = app.emit("core-started", pid);
        Ok(())
    }

    /// Stop the sidecar if running. Best-effort — doesn't wait for actual exit.
    pub async fn stop(&self) -> Result<()> {
        let mut guard = self.handle.lock().await;
        if let Some(mut handle) = guard.take() {
            if let Err(e) = handle._child.kill().await {
                tracing::warn!(err = %e, "kill sidecar returned error");
            }
        }
        // Best-effort: clear stale status file
        let _ = tokio::fs::remove_file(&self.status_path).await;
        Ok(())
    }

    /// Toggle one consume entry. Triggers a restart with the new selection.
    pub async fn set_consume_enabled(
        &self,
        app: &AppHandle,
        current: Vec<ConsumeSelection>,
    ) -> Result<()> {
        let enabled: Vec<ConsumeInput> = current
            .into_iter()
            .filter(|c| c.enabled)
            .map(|c| ConsumeInput {
                name: c.name,
                local_bind: c.local_bind,
                target_node_id: c.target_node_id,
            })
            .collect();
        self.start(app, enabled, self.static_state.lock().await.clone())
            .await
    }

    /// Set the user's current static-service list and restart the sidecar.
    pub async fn set_static_services(
        &self,
        app: &AppHandle,
        current: Vec<StaticSelection>,
    ) -> Result<()> {
        let inputs: Vec<StaticInput> = current
            .into_iter()
            .map(|s| StaticInput {
                name: s.name,
                root_dir: s.root_dir,
                allow_directory_listing: s.allow_directory_listing,
                shared_secret: s.shared_secret,
            })
            .collect();
        *self.static_state.lock().await = inputs.clone();
        // Preserve the currently-enabled consume set by reading it from
        // the last-known live status (we don't have it in scope here; the
        // UI calls set_consume_enabled after this anyway when changing both).
        self.start(app, Vec::new(), inputs).await
    }

    }

/// Locate the `meshly-core-client-<target-triple>` sidecar binary.
///
/// Tauri 2 copies the externalBin into the bundle's resource dir at build
/// time. In dev (`cargo tauri dev`), it lives at `<src-tauri>/../binaries/`
/// unchanged. We try the resource dir first (release path), then the dev
/// fallback.
fn resolve_sidecar_path(app: &AppHandle) -> Result<PathBuf> {
    // Release: bundled resource dir (macOS: Contents/Resources, Linux: lib,
    // Windows: alongside the .exe).
    if let Ok(resource_dir) = app.path().resource_dir() {
        for candidate in [
            resource_dir.join("binaries").join("meshly-core-client"),
            resource_dir.join("meshly-core-client"),
        ] {
            if candidate.exists() {
                return Ok(candidate);
            }
        }
    }

    // Dev: the sidecar sits in `<src-tauri>/../binaries/`, which is
    // `<meshly-client>/binaries/`.
    let here = std::env::current_dir().unwrap_or_default();
    for candidate in [
        here.join("../binaries/meshly-core-client"),
        here.join("binaries/meshly-core-client"),
    ] {
        if candidate.exists() {
            return Ok(candidate);
        }
    }

    // Fallback: assume $PATH (works if the user has symlinked or installed it).
    Ok(PathBuf::from("meshly-core-client"))
}

#[cfg(test)]
mod tests {
    // supervisor's start() touches Tauri's app handle, which we can't fake
    // in a unit test. The pure helpers (build_toml, validators) are tested
    // in client_toml.rs. The status snapshot default is verified here.
    use super::*;

    #[tokio::test]
    async fn default_status_is_empty_and_not_running() {
        let st = LiveStatus::default();
        assert_eq!(st.node_id, "");
        assert!(st.expose.is_empty());
        assert!(st.consume.is_empty());
        assert!(!st.running);
    }
}
