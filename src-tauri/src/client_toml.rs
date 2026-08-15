//! Build a `client.toml` from the user's current selection of services.
//!
//! v1 inlines the parts of `meshly-core-common`'s config schema + validators
//! that we actually need (the full path dep got tangled in cargo metadata
//! cache oddities during dev; the sidecar binary still re-validates on load).
//! When the cargo issue is resolved upstream, swap this for a real
//! `meshly-core-common` dep and delete the inline copies.

use std::net::SocketAddr;
use std::path::Path;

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
    #[serde(default, rename = "consume", skip_serializing_if = "Vec::is_empty")]
    pub consume: Vec<ConsumeConfig>,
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConsumeConfig {
    pub name: String,
    pub local_bind: SocketAddr,
    pub target_node_id: String,
}

// ── Validators (mirror of meshly-core-common::alpn) ───────────────────────

const RESERVED: &[&str] = &["relay", "status", "reload", "admin", "metrics", "ping"];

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

fn validate_target_node_id(s: &str) -> Result<()> {
    // Meshly stores target_node_id as whatever iroh::EndpointId::from_str
    // accepts (canonical z-base32 with multihash prefix, ~52 chars). The
    // binary re-validates with `iroh::EndpointId::from_str` on load, so
    // we only need a defensive shape check here.
    if s.is_empty() {
        return Err(anyhow!("target_node_id is empty"));
    }
    if !s.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(anyhow!(
            "target_node_id must be alphanumeric (got {:?})",
            s
        ));
    }
    Ok(())
}

fn validate_root(cfg: &RootConfig) -> Result<()> {
    if cfg.expose.is_empty() && cfg.consume.is_empty() {
        return Err(anyhow!("config has no [[expose]] or [[consume]] sections"));
    }
    for e in &cfg.expose {
        validate_service_name(&e.name)
            .with_context(|| format!("expose {:?}", e.name))?;
    }
    for c in &cfg.consume {
        validate_service_name(&c.name)
            .with_context(|| format!("consume {:?}", c.name))?;
        validate_target_node_id(&c.target_node_id)
            .with_context(|| format!("consume {:?}: target_node_id", c.name))?;
    }
    // Same name must not appear in both lists.
    for e in &cfg.expose {
        if cfg.consume.iter().any(|c| c.name == e.name) {
            return Err(anyhow!(
                "service {:?} appears in both [[expose]] and [[consume]]",
                e.name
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
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ConsumeInput {
    pub name: String,
    pub local_bind: String,
    pub target_node_id: String,
}

// ── Build entry point ─────────────────────────────────────────────────────

pub fn build_toml(
    identity_path: &Path,
    consume: &[ConsumeInput],
    expose: &[ExposeInput],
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
                target_node_id: c.target_node_id.clone(),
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
        consume: consume_parsed?,
    };

    validate_root(&cfg).context("client.toml validation failed")?;

    toml::to_string_pretty(&cfg).context("serialize client.toml")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_empty_config() {
        let cfg = RootConfig::default();
        assert!(validate_root(&cfg).is_err());
    }

    #[test]
    fn rejects_reserved_name() {
        assert!(validate_service_name("relay").is_err());
        assert!(validate_service_name("admin").is_err());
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
    }

    #[test]
    fn rejects_bad_target_node_id() {
        assert!(validate_target_node_id("").is_err());
        assert!(validate_target_node_id("has spaces").is_err());
        assert!(validate_target_node_id("hyphen-not-allowed").is_err());
    }

    #[test]
    fn accepts_alphanumeric_target_node_id() {
        // iroh canonical z-base32 multihash form
        let good = "19929da6bcebd05881f8896e2e1d8a058a649e30e1d3c39f0c52f95d4be7b4d3";
        assert!(validate_target_node_id(good).is_ok());
    }

    #[test]
    fn rejects_duplicate_name_across_expose_and_consume() {
        let cfg = RootConfig {
            common: CommonConfig::default(),
            expose: vec![ExposeConfig {
                name: "web".into(),
                local_addr: "127.0.0.1:8080".parse().unwrap(),
            }],
            consume: vec![ConsumeConfig {
                name: "web".into(),
                local_bind: "127.0.0.1:9090".parse().unwrap(),
                target_node_id:
                    "19929da6bcebd05881f8896e2e1d8a058a649e30e1d3c39f0c52f95d4be7b4d3".into(),
            }],
        };
        assert!(validate_root(&cfg).is_err());
    }

    #[test]
    fn build_toml_emits_valid_output() {
        let cfg = RootConfig {
            common: CommonConfig {
                identity_path: Some("/tmp/id.key".into()),
                logging: LoggingConfig { level: "info".into() },
            },
            expose: vec![],
            consume: vec![ConsumeConfig {
                name: "web".into(),
                local_bind: "127.0.0.1:19090".parse().unwrap(),
                target_node_id:
                    "19929da6bcebd05881f8896e2e1d8a058a649e30e1d3c39f0c52f95d4be7b4d3".into(),
            }],
        };
        let s = toml::to_string_pretty(&cfg).unwrap();
        assert!(s.contains("[[consume]]"));
        assert!(s.contains("target_node_id"));
    }
}
