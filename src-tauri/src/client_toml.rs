//! Build a `client.toml` from the user's current selection of services.
//!
//! v1 inlines the parts of `meshly-core-common`'s config schema + validators
//! that we actually need (the full path dep got tangled in cargo metadata
//! cache oddities during dev; the sidecar binary still re-validates on load).
//! When the cargo issue is resolved upstream, swap this for a real
//! `meshly-core-common` dep and delete the inline copies.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};

// ── TOML schema (mirror of meshly-core-common::config) ─────────────────────

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RootConfig {
    #[serde(default)]
    pub common: CommonConfig,
    #[serde(default, rename = "expose", skip_serializing_if = "Vec::is_empty")]
    pub expose: Vec<ExposeConfig>,
    #[serde(default, rename = "static", skip_serializing_if = "Vec::is_empty")]
    pub static_services: Vec<StaticConfig>,
    /// Mirror of `[[ssh]]` in the engine: publish a local sshd.
    #[serde(default, rename = "ssh", skip_serializing_if = "Vec::is_empty")]
    pub ssh: Vec<SshConfig>,
    #[serde(default, rename = "consume", skip_serializing_if = "Vec::is_empty")]
    pub consume: Vec<ConsumeConfig>,
    /// Mirror of `[[ssh_forward]]` in the engine: forward a peer's SSH
    /// service to a local port.
    #[serde(default, rename = "ssh_forward", skip_serializing_if = "Vec::is_empty")]
    pub ssh_forward: Vec<SshForwardConfig>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CommonConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub identity_path: Option<std::path::PathBuf>,
    #[serde(default)]
    pub logging: LoggingConfig,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LoggingConfig {
    #[serde(default = "default_log_level")]
    pub level: String,
}

fn default_log_level() -> String { "info".into() }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExposeConfig {
    pub name: String,
    pub local_addr: SocketAddr,
    pub shared_secret: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StaticConfig {
    pub name: String,
    pub root_dir: PathBuf,
    #[serde(default)]
    pub allow_directory_listing: bool,
    pub shared_secret: String,
}

/// Mirror of the engine's `SshExposeConfig` (`[[ssh]]`).
///
/// `keepalive_secs` and `user` are optional in the engine, so they must
/// be skipped when unset — the engine's config uses
/// `skip_serializing_if = "Option::is_none"`. Note the engine treats
/// both an absent key and `0` as "no override, keep iroh's default",
/// so writing `0` buys nothing.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SshConfig {
    pub name: String,
    pub local_addr: SocketAddr,
    pub shared_secret: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keepalive_secs: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConsumeConfig {
    pub name: String,
    pub local_bind: SocketAddr,
    /// The engine's `[[consume]]` authenticates with this HMAC secret.
    /// It must match the provider's `shared_secret` for the service.
    pub shared_secret: String,
}

/// Mirror of the engine's `SshForwardConfig` (`[[ssh_forward]]`).
///
/// `local_bind` may use port `0`; the engine resolves the real port at
/// startup and reports it in `--status`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SshForwardConfig {
    pub name: String,
    pub local_bind: SocketAddr,
    pub shared_secret: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keepalive_secs: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
}

// ── Validators (mirror of meshly-core-common::alpn) ───────────────────────

/// Reserved service names. Must stay in sync with `RESERVED` in
/// `meshly-core-common::alpn` — the engine rejects these at load time,
/// so accepting one here would only surface as a sidecar crash later.
const RESERVED: &[&str] = &[
    "control", "data", "status", "reload", "admin", "metrics", "ping",
];

fn validate_service_name(name: &str) -> Result<()> {
    if name.is_empty() || name.len() > 32 {
        return Err(anyhow!("service name {:?}: must be 1..=32 chars", name));
    }
    if !name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
        return Err(anyhow!(
            "service name {:?}: only lowercase letters, digits, and hyphens",
            name
        ));
    }
    if name.starts_with('-') || name.ends_with('-') {
        return Err(anyhow!(
            "service name {:?}: must not start or end with '-'",
            name
        ));
    }
    if name.contains("--") {
        return Err(anyhow!("service name {:?}: must not contain '--'", name));
    }
    if RESERVED.contains(&name) {
        return Err(anyhow!("service name {:?} is reserved", name));
    }
    Ok(())
}

fn validate_root_dir(path: &Path, name: &str) -> Result<()> {
    if !path.exists() {
        return Err(anyhow!(
            "static {:?}: root_dir {:?} does not exist",
            name,
            path.display()
        ));
    }
    if !path.is_dir() {
        return Err(anyhow!(
            "static {:?}: root_dir {:?} is not a directory",
            name,
            path.display()
        ));
    }
    Ok(())
}

/// Rules shared by the two SSH tables, mirroring `validate_ssh_entry`
/// in the engine's `common::config`.
fn validate_ssh_common(table: &str, name: &str, shared_secret: &str) -> Result<()> {
    validate_service_name(name).with_context(|| format!("{table} {name:?}"))?;
    if shared_secret.is_empty() {
        return Err(anyhow!("{table} {name:?}: shared_secret is empty"));
    }
    Ok(())
}

/// Shared-secret and login-hint rules for `[[ssh_forward]]`.
fn validate_ssh_user(table: &str, name: &str, user: Option<&str>) -> Result<()> {
    // `user` is pasted into a shell command in the engine's startup log,
    // so it must not be able to smuggle in a second argument.
    if let Some(u) = user {
        if u.is_empty() {
            return Err(anyhow!("{table} {name:?}: user is present but empty"));
        }
        if u.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(anyhow!(
                "{table} {name:?}: user {u:?} must not contain whitespace or control characters"
            ));
        }
    }
    Ok(())
}

fn validate_root(cfg: &RootConfig) -> Result<()> {
    if cfg.expose.is_empty()
        && cfg.static_services.is_empty()
        && cfg.ssh.is_empty()
        && cfg.consume.is_empty()
        && cfg.ssh_forward.is_empty()
    {
        return Err(anyhow!(
            "config has no [[expose]], [[static]], [[ssh]], [[consume]], or [[ssh_forward]] sections"
        ));
    }
    for e in &cfg.expose {
        validate_service_name(&e.name)
            .with_context(|| format!("expose {:?}", e.name))?;
        if e.shared_secret.is_empty() {
            return Err(anyhow!("expose {:?}: shared_secret is empty", e.name));
        }
    }
    for s in &cfg.static_services {
        validate_service_name(&s.name)
            .with_context(|| format!("static {:?}", s.name))?;
        if s.shared_secret.is_empty() {
            return Err(anyhow!("static {:?}: shared_secret is empty", s.name));
        }
        validate_root_dir(&s.root_dir, &s.name)?;
    }
    for s in &cfg.ssh {
        validate_ssh_common("ssh", &s.name, &s.shared_secret)?;
        validate_ssh_user("ssh", &s.name, s.user.as_deref())?;
    }
    for c in &cfg.consume {
        validate_service_name(&c.name)
            .with_context(|| format!("consume {:?}", c.name))?;
        if c.shared_secret.is_empty() {
            return Err(anyhow!("consume {:?}: shared_secret is empty", c.name));
        }
    }
    for s in &cfg.ssh_forward {
        validate_ssh_common("ssh_forward", &s.name, &s.shared_secret)?;
        validate_ssh_user("ssh_forward", &s.name, s.user.as_deref())?;
    }

    // All five tables publish into the same ALPN namespace
    // (`meshly-core/<name>`), so a name may appear at most once across
    // all of them — two entries on one name would make the engine
    // register one ALPN twice. This mirrors the engine's own check.
    let mut declared: Vec<(&str, &str)> = Vec::new();
    for e in &cfg.expose {
        declared.push(("expose", e.name.as_str()));
    }
    for s in &cfg.static_services {
        declared.push(("static", s.name.as_str()));
    }
    for s in &cfg.ssh {
        declared.push(("ssh", s.name.as_str()));
    }
    for c in &cfg.consume {
        declared.push(("consume", c.name.as_str()));
    }
    for s in &cfg.ssh_forward {
        declared.push(("ssh_forward", s.name.as_str()));
    }
    // `insert` returns the value it replaced, so `prev` is the table
    // that claimed the name first — which is the one the operator
    // needs to see named in the error.
    let mut first_seen: std::collections::HashMap<&str, &str> = std::collections::HashMap::new();
    for (table, name) in declared {
        if let Some(prev) = first_seen.insert(name, table) {
            return Err(anyhow!(
                "service {name:?} appears in both [[{prev}]] and [[{table}]]"
            ));
        }
    }
    Ok(())
}

// ── IPC types ─────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ExposeInput {
    pub name: String,
    pub local_addr: String,
    pub shared_secret: String,
}

/// One user-configured HTTP static file service. The shared_secret is
/// generated and stored by the GUI per service so that any consumer
/// (granted by the user via meshly-web) can authenticate.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct StaticInput {
    pub name: String,
    pub root_dir: String,
    #[serde(default)]
    pub allow_directory_listing: bool,
    pub shared_secret: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ConsumeInput {
    pub name: String,
    pub local_bind: String,
    /// HMAC secret for this service. The engine requires one per
    /// `[[consume]]`; it must match the provider's `shared_secret`.
    pub shared_secret: String,
}

/// One SSH service this device publishes.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SshInput {
    pub name: String,
    /// Local sshd to expose (e.g. `127.0.0.1:22`).
    pub local_addr: String,
    pub shared_secret: String,
    #[serde(default)]
    pub keepalive_secs: Option<u64>,
    /// Optional login hint, surfaced by the engine in its logs.
    #[serde(default)]
    pub user: Option<String>,
}

/// One SSH service this device forwards to a local port.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SshForwardInput {
    pub name: String,
    /// Local listener. Port `0` lets the engine (OS) pick a free port.
    pub local_bind: String,
    pub shared_secret: String,
    #[serde(default)]
    pub keepalive_secs: Option<u64>,
    #[serde(default)]
    pub user: Option<String>,
}

// ── Build entry point ─────────────────────────────────────────────────────

#[allow(clippy::too_many_arguments)]
pub fn build_toml(
    identity_path: &Path,
    consume: &[ConsumeInput],
    expose: &[ExposeInput],
    static_services: &[StaticInput],
    ssh: &[SshInput],
    ssh_forward: &[SshForwardInput],
) -> Result<String> {
    let expose_parsed: Result<Vec<ExposeConfig>> = expose
        .iter()
        .map(|e| {
            let local_addr: SocketAddr = e.local_addr.parse().with_context(|| {
                format!("expose {}: invalid local_addr {:?}", e.name, e.local_addr)
            })?;
            Ok(ExposeConfig {
                name: e.name.clone(),
                local_addr,
                shared_secret: e.shared_secret.clone(),
            })
        })
        .collect();
    let static_parsed: Result<Vec<StaticConfig>> = static_services
        .iter()
        .map(|s| {
            Ok(StaticConfig {
                name: s.name.clone(),
                root_dir: PathBuf::from(&s.root_dir),
                allow_directory_listing: s.allow_directory_listing,
                shared_secret: s.shared_secret.clone(),
            })
        })
        .collect();
    let consume_parsed: Result<Vec<ConsumeConfig>> = consume
        .iter()
        .map(|c| {
            let local_bind: SocketAddr = c.local_bind.parse().with_context(|| {
                format!("consume {}: invalid local_bind {:?}", c.name, c.local_bind)
            })?;
            Ok(ConsumeConfig {
                name: c.name.clone(),
                local_bind,
                shared_secret: c.shared_secret.clone(),
            })
        })
        .collect();
    let ssh_parsed: Result<Vec<SshConfig>> = ssh
        .iter()
        .map(|s| {
            let local_addr: SocketAddr = s.local_addr.parse().with_context(|| {
                format!("ssh {}: invalid local_addr {:?}", s.name, s.local_addr)
            })?;
            Ok(SshConfig {
                name: s.name.clone(),
                local_addr,
                shared_secret: s.shared_secret.clone(),
                keepalive_secs: s.keepalive_secs,
                user: s.user.clone(),
            })
        })
        .collect();
    let ssh_forward_parsed: Result<Vec<SshForwardConfig>> = ssh_forward
        .iter()
        .map(|s| {
            let local_bind: SocketAddr = s.local_bind.parse().with_context(|| {
                format!("ssh_forward {}: invalid local_bind {:?}", s.name, s.local_bind)
            })?;
            Ok(SshForwardConfig {
                name: s.name.clone(),
                local_bind,
                shared_secret: s.shared_secret.clone(),
                keepalive_secs: s.keepalive_secs,
                user: s.user.clone(),
            })
        })
        .collect();

    let cfg = RootConfig {
        common: CommonConfig {
            identity_path: Some(identity_path.to_path_buf()),
            logging: LoggingConfig {
                level: "info".into(),
            },
        },
        expose: expose_parsed?,
        static_services: static_parsed?,
        ssh: ssh_parsed?,
        consume: consume_parsed?,
        ssh_forward: ssh_forward_parsed?,
    };

    validate_root(&cfg).context("client.toml validation failed")?;

    toml::to_string_pretty(&cfg).context("serialize client.toml")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn rejects_empty_config() {
        let cfg = RootConfig::default();
        assert!(validate_root(&cfg).is_err());
    }

    #[test]
    fn rejects_reserved_name() {
        // Must mirror `RESERVED` in `meshly-core-common::alpn` exactly.
        for name in [
            "control",
            "data",
            "status",
            "reload",
            "admin",
            "metrics",
            "ping",
        ] {
            assert!(
                validate_service_name(name).is_err(),
                "{name:?} is reserved by the engine and must be rejected here too"
            );
        }
    }

    #[test]
    fn relay_is_not_reserved() {
        // The engine's RESERVED list does NOT include "relay" — this
        // mirror used to, which meant the GUI rejected a service name
        // the engine would have accepted. Pin the corrected behaviour.
        assert!(validate_service_name("relay").is_ok());
    }

    #[test]
    fn rejects_bad_service_name_shape() {
        assert!(validate_service_name("").is_err());
        assert!(validate_service_name("-foo").is_err());
        assert!(validate_service_name("foo-").is_err());
        assert!(validate_service_name("foo--bar").is_err());
        assert!(validate_service_name("FOO").is_err());
        assert!(validate_service_name("a".repeat(33).as_str()).is_err());
    }

    #[test]
    fn accepts_good_service_name() {
        assert!(validate_service_name("web").is_ok());
        assert!(validate_service_name("lan-db-1").is_ok());
        assert!(validate_service_name("home").is_ok());
    }

    #[test]
    fn rejects_duplicate_name_across_expose_and_consume() {
        let cfg = RootConfig {
            common: CommonConfig::default(),
            expose: vec![ExposeConfig {
                name: "web".into(),
                local_addr: "127.0.0.1:8080".parse().unwrap(),
                shared_secret: "s".into(),
            }],
            static_services: vec![],
            ssh: vec![],
            consume: vec![ConsumeConfig {
                name: "web".into(),
                local_bind: "127.0.0.1:9090".parse().unwrap(),
                shared_secret: "s".into(),
            }],
            ssh_forward: vec![],
        };
        assert!(validate_root(&cfg).is_err());
    }

    #[test]
    fn rejects_duplicate_name_across_ssh_and_expose() {
        // Both would register ALPN `meshly-core/home` in the engine.
        let cfg = RootConfig {
            common: CommonConfig::default(),
            expose: vec![ExposeConfig {
                name: "home".into(),
                local_addr: "127.0.0.1:8080".parse().unwrap(),
                shared_secret: "s".into(),
            }],
            static_services: vec![],
            ssh: vec![SshConfig {
                name: "home".into(),
                local_addr: "127.0.0.1:22".parse().unwrap(),
                shared_secret: "s".into(),
                keepalive_secs: None,
                user: None,
            }],
            consume: vec![],
            ssh_forward: vec![],
        };
        let err = validate_root(&cfg).unwrap_err();
        let msg = format!("{err:#}");
        assert!(msg.contains("expose") && msg.contains("ssh"), "got: {msg}");
    }

    #[test]
    fn rejects_duplicate_name_across_ssh_forward_and_consume() {
        let cfg = RootConfig {
            common: CommonConfig::default(),
            expose: vec![],
            static_services: vec![],
            ssh: vec![],
            consume: vec![ConsumeConfig {
                name: "office".into(),
                local_bind: "127.0.0.1:2222".parse().unwrap(),
                shared_secret: "s".into(),
            }],
            ssh_forward: vec![SshForwardConfig {
                name: "office".into(),
                local_bind: "127.0.0.1:0".parse().unwrap(),
                shared_secret: "s".into(),
                keepalive_secs: None,
                user: None,
            }],
        };
        let err = validate_root(&cfg).unwrap_err();
        let msg = format!("{err:#}");
        assert!(msg.contains("consume") && msg.contains("ssh_forward"), "got: {msg}");
    }

    #[test]
    fn accepts_a_config_that_only_forwards_ssh() {
        // The "no sections" check must count the SSH tables, or a
        // user whose only service is an SSH forward gets a bogus error.
        let cfg = RootConfig {
            common: CommonConfig::default(),
            expose: vec![],
            static_services: vec![],
            ssh: vec![],
            consume: vec![],
            ssh_forward: vec![SshForwardConfig {
                name: "office".into(),
                local_bind: "127.0.0.1:0".parse().unwrap(),
                shared_secret: "s".into(),
                keepalive_secs: Some(15),
                user: Some("root".into()),
            }],
        };
        assert!(validate_root(&cfg).is_ok());
    }

    #[test]
    fn rejects_ssh_forward_user_with_whitespace() {
        let cfg = RootConfig {
            common: CommonConfig::default(),
            expose: vec![],
            static_services: vec![],
            ssh: vec![],
            consume: vec![],
            ssh_forward: vec![SshForwardConfig {
                name: "office".into(),
                local_bind: "127.0.0.1:0".parse().unwrap(),
                shared_secret: "s".into(),
                keepalive_secs: None,
                user: Some("root; rm -rf /".into()),
            }],
        };
        let err = validate_root(&cfg).unwrap_err();
        let msg = format!("{err:#}");
        assert!(msg.contains("whitespace"), "got: {msg}");
    }

    #[test]
    fn rejects_ssh_with_empty_shared_secret() {
        let cfg = RootConfig {
            common: CommonConfig::default(),
            expose: vec![],
            static_services: vec![],
            ssh: vec![SshConfig {
                name: "home".into(),
                local_addr: "127.0.0.1:22".parse().unwrap(),
                shared_secret: String::new(),
                keepalive_secs: None,
                user: None,
            }],
            consume: vec![],
            ssh_forward: vec![],
        };
        let err = validate_root(&cfg).unwrap_err();
        let msg = format!("{err:#}");
        assert!(msg.contains("shared_secret"), "got: {msg}");
    }

    #[test]
    fn build_toml_emits_valid_output() {
        let cfg = RootConfig {
            common: CommonConfig {
                identity_path: Some("/tmp/id.key".into()),
                logging: LoggingConfig { level: "info".into() },
            },
            expose: vec![],
            static_services: vec![],
            ssh: vec![],
            consume: vec![ConsumeConfig {
                name: "web".into(),
                local_bind: "127.0.0.1:19090".parse().unwrap(),
                shared_secret: "s".into(),
            }],
            ssh_forward: vec![],
        };
        let s = toml::to_string_pretty(&cfg).unwrap();
        assert!(s.contains("[[consume]]"));
        assert!(s.contains("shared_secret"));
    }

    #[test]
    fn build_toml_round_trips_static_entry() {
        let dir = tempdir().unwrap();
        let consume: Vec<ConsumeInput> = vec![ConsumeInput {
            name: "ssh".into(),
            local_bind: "127.0.0.1:19090".into(),
            shared_secret: "secret".into(),
        }];
        let expose: Vec<ExposeInput> = vec![];
        let static_services = vec![StaticInput {
            name: "files".into(),
            root_dir: dir.path().to_string_lossy().into_owned(),
            allow_directory_listing: true,
            shared_secret: "secret".into(),
        }];
        let s = build_toml(dir.path(), &consume, &expose, &static_services, &[], &[]).unwrap();
        assert!(s.contains("[[static]]"));
        assert!(s.contains("allow_directory_listing = true"));
        assert!(s.contains("root_dir"));
    }

    #[test]
    fn build_toml_emits_ssh_and_ssh_forward() {
        let dir = tempdir().unwrap();
        let ssh = vec![SshInput {
            name: "home".into(),
            local_addr: "127.0.0.1:22".into(),
            shared_secret: "secret".into(),
            keepalive_secs: Some(15),
            user: Some("ubuntu".into()),
        }];
        let ssh_forward = vec![SshForwardInput {
            name: "office".into(),
            // Ephemeral: the engine reports the resolved port in --status.
            local_bind: "127.0.0.1:0".into(),
            shared_secret: "secret".into(),
            keepalive_secs: None,
            user: Some("root".into()),
        }];
        let s = build_toml(
            dir.path(),
            &[],
            &[],
            &[],
            &ssh,
            &ssh_forward,
        )
        .unwrap();
        assert!(s.contains("[[ssh]]"), "got: {s}");
        assert!(s.contains("[[ssh_forward]]"), "got: {s}");
        assert!(s.contains("keepalive_secs = 15"), "got: {s}");
        assert!(s.contains("local_bind = \"127.0.0.1:0\""), "got: {s}");
        // An unset keepalive must be omitted, not written as 0 — the
        // engine treats Some(0) as "disable keep-alive".
        let fwd_section = s.split("[[ssh_forward]]").nth(1).unwrap();
        assert!(
            !fwd_section.contains("keepalive_secs"),
            "unset keepalive_secs leaked into [[ssh_forward]]: {fwd_section}"
        );
    }

    #[test]
    fn build_toml_rejects_ssh_forward_colliding_with_consume() {
        let dir = tempdir().unwrap();
        let consume = vec![ConsumeInput {
            name: "home".into(),
            local_bind: "127.0.0.1:2222".into(),
            shared_secret: "secret".into(),
        }];
        let ssh_forward = vec![SshForwardInput {
            name: "home".into(),
            local_bind: "127.0.0.1:0".into(),
            shared_secret: "secret".into(),
            keepalive_secs: None,
            user: None,
        }];
        let err = build_toml(
            dir.path(),
            &consume,
            &[],
            &[],
            &[],
            &ssh_forward,
        )
        .unwrap_err();
        let msg = format!("{err:#}");
        assert!(msg.contains("consume") && msg.contains("ssh_forward"), "got: {msg}");
    }

    #[test]
    fn build_toml_rejects_static_with_missing_root_dir() {
        let consume: Vec<ConsumeInput> = vec![];
        let expose: Vec<ExposeInput> = vec![];
        let static_services = vec![StaticInput {
            name: "files".into(),
            root_dir: "/no/such/path/at/all".into(),
            allow_directory_listing: false,
            shared_secret: "secret".into(),
        }];
        let err = build_toml(dir(), &consume, &expose, &static_services, &[], &[]).unwrap_err();
        let msg = format!("{err:#}");
        assert!(msg.contains("does not exist"), "got: {msg}");
    }

    #[test]
    fn build_toml_rejects_static_with_file_root_dir() {
        // Pick a known file (this crate's Cargo.toml, two levels up).
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        let consume: Vec<ConsumeInput> = vec![];
        let expose: Vec<ExposeInput> = vec![];
        let static_services = vec![StaticInput {
            name: "files".into(),
            root_dir: manifest.to_string_lossy().into_owned(),
            allow_directory_listing: false,
            shared_secret: "secret".into(),
        }];
        let err = build_toml(dir(), &consume, &expose, &static_services, &[], &[]).unwrap_err();
        let msg = format!("{err:#}");
        assert!(msg.contains("not a directory"), "got: {msg}");
    }

    #[test]
    fn build_toml_rejects_duplicate_across_static_and_consume() {
        let dir = tempdir().unwrap();
        let consume = vec![ConsumeInput {
            name: "files".into(),
            local_bind: "127.0.0.1:19090".into(),
            shared_secret: "secret".into(),
        }];
        let expose: Vec<ExposeInput> = vec![];
        let static_services = vec![StaticInput {
            name: "files".into(),
            root_dir: dir.path().to_string_lossy().into_owned(),
            allow_directory_listing: false,
            shared_secret: "secret".into(),
        }];
        let err = build_toml(
            dir.path(),
            &consume,
            &expose,
            &static_services,
            &[],
            &[],
        )
        .unwrap_err();
        let msg = format!("{err:#}");
        assert!(msg.contains("[[static]] and [[consume]]"), "got: {msg}");
    }

    /// A scratch identity path for tests that never read it.
    fn dir() -> &'static Path {
        Path::new("/tmp")
    }
}
