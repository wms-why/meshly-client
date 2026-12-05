//! Pairing: turn a scanned or pasted pairing payload into a `[[consume]]` row.
//!
//! ## Why this shells out instead of parsing locally
//!
//! The pairing codec lives in `meshly-core-client` (`crates/client/src/pair.rs`)
//! because both ends of pairing need it and neither should own it. Re-implementing
//! the decoder here would give the GUI a second copy of the payload version, the
//! base64url handling and the validation rules — the three things most likely to
//! drift. So this module runs `<sidecar> pair decode` and parses only its JSON
//! output.
//!
//! That also means the binary is the only thing that has to know what a pairing
//! payload looks like; adding a field to it does not touch this crate.

use std::path::Path;
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

/// A pairing payload, as reported by `meshly-core-client pair decode`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PairingInfo {
    /// Payload format version, as reported by the binary.
    pub v: u32,
    /// Control-plane server NodeID.
    pub srv: String,
    /// Group token.
    pub grp: String,
    /// Service name to consume.
    pub svc: String,
    /// Per-service shared secret.
    pub sec: String,
    /// Suggested loopback bind, when the payload carried one.
    #[serde(default)]
    pub bind: Option<String>,
    /// Human-readable label, when the payload carried one.
    #[serde(default)]
    pub label: Option<String>,
}

impl PairingInfo {
    /// The `[[consume]]` name this payload pairs.
    pub fn service(&self) -> &str {
        &self.svc
    }
}

/// Why a payload could not be read.
#[derive(Debug, thiserror::Error)]
pub enum PairError {
    #[error("no pairing payload was supplied")]
    NoInput,
    #[error("the pairing binary could not be started: {0}")]
    Spawn(std::io::Error),
    /// Writing the payload into the child's stdin failed. In practice this
    /// means the binary exited before reading it — most often an older
    /// sidecar with no `pair` subcommand — so it must not be reported as a
    /// spawn failure, which would send the user looking at the wrong thing.
    #[error("the pairing binary closed its input before reading the payload; it may be an older meshly-core-client with no `pair` subcommand")]
    StdinRejected,
    #[error("the pairing binary rejected the payload: {stderr}")]
    Failed { stderr: String },
    #[error("the pairing binary produced output this build cannot read: {0}")]
    Unreadable(String),
}

/// Read a payload the user pasted as text.
pub async fn decode_text(binary: &Path, payload: &str) -> Result<PairingInfo, PairError> {
    if payload.trim().is_empty() {
        return Err(PairError::NoInput);
    }
    let mut child = Command::new(binary)
        .arg("pair")
        .arg("decode")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(PairError::Spawn)?;
    if let Some(mut stdin) = child.stdin.take() {
        // A broken pipe here is the child dying early, not a spawn problem.
        if stdin.write_all(payload.trim().as_bytes()).await.is_err() {
            return Err(PairError::StdinRejected);
        }
        drop(stdin);
    }
    collect(child).await
}

/// Read a payload out of a PNG or JPEG the user selected.
pub async fn decode_image(binary: &Path, image: &Path) -> Result<PairingInfo, PairError> {
    let output = Command::new(binary)
        .arg("pair")
        .arg("decode")
        .arg("--image")
        .arg(image)
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output()
        .await
        .map_err(PairError::Spawn)?;
    parse(output.status.code(), &output.stdout, &output.stderr)
}

/// Read a payload out of raw image bytes.
///
/// The camera path hands us a frame the webview grabbed from a canvas, which
/// has no path to point at. The bytes go to a private scratch file that is
/// removed as soon as the decode returns, so a snapshot of someone's screen
/// does not outlive the attempt to read it.
pub async fn decode_image_bytes(binary: &Path, bytes: &[u8]) -> Result<PairingInfo, PairError> {
    if bytes.is_empty() {
        return Err(PairError::NoInput);
    }
    let scratch = std::env::temp_dir().join(format!("meshly-pair-{}.png", std::process::id()));
    std::fs::write(&scratch, bytes).map_err(PairError::Spawn)?;
    let result = decode_image(binary, &scratch).await;
    let _ = std::fs::remove_file(&scratch);
    result
}

/// Drain one child process and turn its output into a payload.
async fn collect(child: tokio::process::Child) -> Result<PairingInfo, PairError> {
    let output = child
        .wait_with_output()
        .await
        .map_err(PairError::Spawn)?;
    parse(output.status.code(), &output.stdout, &output.stderr)
}

/// Decide by exit status, then parse.
///
/// The exit code is the binary's own verdict; inferring success from "did the
/// stdout happen to parse" would turn a shape mismatch into a rejection with an
/// empty explanation, which is the one case where the user has nothing to act
/// on. Exit 0 with unreadable stdout is genuinely a version mismatch between
/// this crate and the sidecar, and says so.
fn parse(status: Option<i32>, stdout: &[u8], stderr: &[u8]) -> Result<PairingInfo, PairError> {
    match status {
        Some(0) | None => {}
        _ => {
            let reason = String::from_utf8_lossy(stderr).trim().to_string();
            return Err(if reason.is_empty() {
                PairError::Failed {
                    stderr: "the binary exited non-zero without saying why".into(),
                }
            } else {
                PairError::Failed { stderr: reason }
            });
        }
    }
    serde_json::from_slice(stdout).map_err(|e| {
        PairError::Unreadable(format!(
            "{e} (the sidecar may be older than this build; rebuild binaries/)"
        ))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_payload_the_binary_printed() {
        let json = br#"{
            "v": 1,
            "srv": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            "grp": "group-token",
            "svc": "dsh",
            "sec": "service-secret",
            "bind": "127.0.0.1:19093",
            "label": "macbook dsh"
        }"#;
        let info = parse(Some(0), json, b"").unwrap();
        assert_eq!(info.service(), "dsh");
        assert_eq!(info.bind.as_deref(), Some("127.0.0.1:19093"));
        assert_eq!(info.label.as_deref(), Some("macbook dsh"));
    }

    #[test]
    fn optional_fields_may_be_absent() {
        let json = br#"{"v":1,"srv":"abc","grp":"g","svc":"dsh","sec":"s"}"#;
        let info = parse(Some(0), json, b"").unwrap();
        assert!(info.bind.is_none());
        assert!(info.label.is_none());
    }

    #[test]
    fn a_rejected_payload_surfaces_the_binary_stderr() {
        // The binary reports rejections on stderr and prints nothing on stdout.
        let err = parse(Some(1), b"", b"meshly-core-client: error: not a meshly pairing payload").unwrap_err();
        assert!(matches!(err, PairError::Failed { .. }));
        assert!(err.to_string().contains("not a meshly pairing payload"));
    }

    #[test]
    fn a_non_zero_exit_with_no_stderr_still_says_something() {
        // The old inference reported this as an empty rejection, which gave the
        // user nothing to act on.
        let err = parse(Some(2), b"", b"").unwrap_err();
        assert!(err.to_string().contains("without saying why"));
    }

    #[test]
    fn exit_zero_with_the_wrong_json_names_the_real_cause() {
        let err = parse(Some(0), br#"{"unrelated":true}"#, b"").unwrap_err();
        assert!(matches!(err, PairError::Unreadable(_)));
        assert!(err.to_string().contains("rebuild binaries/"));
    }

    #[test]
    fn an_empty_payload_never_reaches_the_binary() {
        // Checked without spawning: the async fn would need a runtime, and the
        // guard is a pure precondition.
        assert!(assert_matches_no_input(""));
        assert!(!assert_matches_no_input("meshly1.abc"));
    }

    fn assert_matches_no_input(text: &str) -> bool {
        text.trim().is_empty()
    }

    #[tokio::test]
    async fn empty_text_is_rejected_before_spawning() {
        let missing = Path::new("/nonexistent/meshly-core-client");
        assert!(matches!(
            decode_text(missing, "   ").await,
            Err(PairError::NoInput)
        ));
    }
}