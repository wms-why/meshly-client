//! Read-only "is the bundled core behind?" check.
//!
//! `meshly-core-client update --check` prints one line and never downloads or
//! writes anything:
//!
//! ```text
//! current v0.1.0, latest v0.2.0
//! ```
//!
//! with exit `0` for "already up to date", `2` for "an update is available" and
//! `1` for "something went wrong". This module runs exactly that command,
//! parses the line and reports the verdict — it deliberately has no way to
//! install anything.
//!
//! ## Why this app never applies the update
//!
//! The binary this app supervises lives *inside* the signed bundle
//! (`bundle.externalBin`, resolved by [`crate::supervisor::resolve_sidecar_path`]).
//! Replacing a file inside a signed macOS bundle invalidates the signature, and
//! this repo has no release pipeline to publish a replacement through, so the
//! honest story is: report the gap, and let an app release refresh `binaries/`.
//! `meshly-core-client update` is a tool for a *separately installed* CLI.
//!
//! The check spawns its own short-lived process, so it neither requires nor
//! disturbs the supervised sidecar. It is bounded by [`CHECK_TIMEOUT`] so a hung
//! release-lookup request cannot wedge the UI, and it never retries.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::process::Command;
use tokio::time::timeout;

/// Hard ceiling for the whole child process. `--check` normally answers in well
/// under a second; this only exists so a stalled network call cannot leave the
/// settings card spinning forever.
pub const CHECK_TIMEOUT: Duration = Duration::from_secs(20);

/// Exit code `meshly-core-client update --check` reserves for "an update is
/// available".
const EXIT_UPDATE_AVAILABLE: i32 = 2;

/// The verdict, as handed to the frontend.
///
/// `error` is data, not a failed command: "could not check" is a normal outcome
/// (offline, old sidecar, unreadable output) that the card has to render, so the
/// Tauri command always resolves with this payload rather than rejecting.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CoreUpdateCheck {
    /// Bundled version, without the leading `v` (`0.1.0`).
    pub current: String,
    /// Newest published release tag, without the leading `v` (`0.2.0`). Empty
    /// when the check failed.
    pub latest: String,
    /// True only when the binary said so and the output parsed.
    pub available: bool,
    /// Human-readable reason the check could not be completed, or why the
    /// output was unreadable. `None` means the verdict is trustworthy.
    pub error: Option<String>,
}

impl CoreUpdateCheck {
    fn failed(reason: impl Into<String>) -> Self {
        Self {
            current: String::new(),
            latest: String::new(),
            available: false,
            error: Some(reason.into()),
        }
    }
}

/// Run `<binary> update --check` and interpret the result.
///
/// Spawn failures, unreadable output and timeouts all come back as
/// `error: Some(..)` — this never panics and never propagates an error, because
/// every one of those outcomes has a sensible rendering.
pub async fn check(binary: &Path) -> CoreUpdateCheck {
    let mut cmd = Command::new(binary);
    cmd.arg("update")
        .arg("--check")
        // `--check` reads no stdin. Leaving it inherited would let the child
        // block on a prompt it should not be showing.
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // Dropping the future on timeout drops the child, which kills it.
        .kill_on_drop(true);

    let child = match cmd.spawn() {
        Ok(child) => child,
        Err(e) => {
            return CoreUpdateCheck::failed(format!(
                "could not start {}: {e}",
                binary.display()
            ))
        }
    };

    match timeout(CHECK_TIMEOUT, child.wait_with_output()).await {
        Ok(Ok(output)) => parse_check_output(
            output.status.code(),
            &output.stdout,
            &output.stderr,
        ),
        Ok(Err(e)) => CoreUpdateCheck::failed(format!(
            "`meshly-core-client update --check` failed: {e}"
        )),
        Err(_) => CoreUpdateCheck::failed(format!(
            "`meshly-core-client update --check` did not finish within {}s and was stopped",
            CHECK_TIMEOUT.as_secs()
        )),
    }
}

/// Decide by exit status, then read the reported versions.
///
/// The exit code is the binary's own verdict, so it wins; the stdout line only
/// supplies the two version strings. If the code says "up to date" or "update
/// available" but the line is missing or does not parse, that is a version
/// mismatch (an older sidecar without `update`) and is reported as such instead
/// of guessing a version.
pub fn parse_check_output(exit: Option<i32>, stdout: &[u8], stderr: &[u8]) -> CoreUpdateCheck {
    let text = String::from_utf8_lossy(stdout);

    let parsed = text.lines().find_map(parse_versions);
    match exit {
        Some(0) | Some(EXIT_UPDATE_AVAILABLE) => match parsed {
            Some((current, latest)) => CoreUpdateCheck {
                current,
                latest,
                available: exit == Some(EXIT_UPDATE_AVAILABLE),
                error: None,
            },
            None => CoreUpdateCheck::failed(format!(
                "could not read the update check output: {} \
                 (the bundled meshly-core-client may be older than this build — refresh binaries/)",
                describe(exit, &text, stderr)
            )),
        },
        other => CoreUpdateCheck::failed(format!(
            "`meshly-core-client update --check` {}: {}",
            match other {
                Some(code) => format!("exited with code {code}"),
                // `code()` is None when the child was killed by a signal.
                None => "was killed before it reported a result".to_string(),
            },
            explain(stderr)
        )),
    }
}

/// Pull `(current, latest)` out of one contract line.
///
/// The documented shape is `current v0.1.0, latest v0.2.0`; whitespace is
/// tolerated, wording is not (a reworded line is a contract change, not
/// something to guess around).
fn parse_versions(line: &str) -> Option<(String, String)> {
    let (left, right) = line.split_once(',')?;
    let current = field(left, "current")?;
    let latest = field(right, "latest")?;
    Some((current, latest))
}

/// `" current v0.1.0 "` → `"0.1.0"`, given the expected label.
fn field(chunk: &str, label: &str) -> Option<String> {
    let mut words = chunk.split_whitespace();
    if words.next()? != label {
        return None;
    }
    let value = words.next()?;
    if words.next().is_some() {
        return None;
    }
    trim_version(value)
}

/// Validate a `v`-prefixed version and drop the prefix.
///
/// A release tag arrives as written upstream (`v0.2.0`), while the running
/// version is the crate's `CARGO_PKG_VERSION` printed behind a literal `v`. Both
/// normalise here so the payload is unambiguous and the UI can add the `v` back
/// once.
fn trim_version(raw: &str) -> Option<String> {
    let bare = raw.strip_prefix('v').unwrap_or(raw);
    is_semver_like(bare).then(|| bare.to_string())
}

/// Loose `MAJOR[.MINOR[.PATCH]]` check, with an optional pre-release/build
/// suffix. Enough to reject prose; deliberately not a semver implementation,
/// since this crate uses no semver dependency and does not compare versions.
fn is_semver_like(text: &str) -> bool {
    let core = text.split(['-', '+']).next().unwrap_or_default();
    if core.is_empty() {
        return false;
    }
    core.split('.').all(|part| {
        !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit())
    })
}

/// One sentence describing what the binary actually printed, for the
/// "output did not parse" case.
fn describe(exit: Option<i32>, stdout: &str, stderr: &[u8]) -> String {
    let out = stdout.trim();
    let err = String::from_utf8_lossy(stderr);
    let err = err.trim();
    let code = match exit {
        Some(code) => format!("exit {code}"),
        None => "no exit code".to_string(),
    };
    let mut parts = vec![code];
    if out.is_empty() && err.is_empty() {
        parts.push("it printed nothing".to_string());
    }
    if !out.is_empty() {
        parts.push(format!("stdout {out:?}"));
    }
    if !err.is_empty() {
        parts.push(format!("stderr {err:?}"));
    }
    truncate(&parts.join(", "), 400)
}

/// The child's own explanation, or an honest admission that there is none.
fn explain(stderr: &[u8]) -> String {
    let text = String::from_utf8_lossy(stderr);
    let text = text.trim();
    if text.is_empty() {
        "it gave no reason on stderr".to_string()
    } else {
        truncate(text, 400)
    }
}

/// Keep error payloads renderable in a card: a runaway stderr must not become a
/// wall of text in the WebView.
fn truncate(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let head: String = text.chars().take(max).collect();
    format!("{head}…")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_current_build_reports_up_to_date() {
        let got = parse_check_output(Some(0), b"current v0.1.0, latest v0.1.0\n", b"");
        assert_eq!(
            got,
            CoreUpdateCheck {
                current: "0.1.0".into(),
                latest: "0.1.0".into(),
                available: false,
                error: None,
            }
        );
    }

    #[test]
    fn exit_two_means_an_update_is_available() {
        let got = parse_check_output(Some(2), b"current v0.1.0, latest v0.2.0\n", b"");
        assert_eq!(got.current, "0.1.0");
        assert_eq!(got.latest, "0.2.0");
        assert!(got.available);
        assert_eq!(got.error, None);
    }

    #[test]
    fn a_tag_without_a_leading_v_still_parses() {
        // The tag comes straight from the release name, so the `v` is upstream's
        // choice, not the contract's.
        let got = parse_check_output(Some(2), b"current v0.1.0, latest 0.2.0", b"");
        assert!(got.available);
        assert_eq!(got.latest, "0.2.0");
    }

    #[test]
    fn a_pre_release_suffix_is_still_a_version() {
        let got = parse_check_output(
            Some(2),
            b"current v0.1.0, latest v0.2.0-rc.1\n",
            b"",
        );
        assert!(got.error.is_none());
        assert_eq!(got.latest, "0.2.0-rc.1");
    }

    #[test]
    fn garbage_stdout_is_reported_rather_than_guessed() {
        let got = parse_check_output(Some(0), b"hello, world!\n", b"");
        assert!(!got.available);
        assert_eq!(got.current, "");
        let err = got.error.expect("error");
        // The raw output has to survive into the message, or the user has
        // nothing to report.
        assert!(err.contains("hello, world!"), "{err}");
        assert!(err.contains("refresh binaries/"), "{err}");
    }

    #[test]
    fn a_reworded_contract_line_is_not_matched() {
        let got = parse_check_output(
            Some(0),
            b"current: v0.1.0 latest: v0.1.0\n",
            b"",
        );
        assert!(got.error.is_some());
    }

    #[test]
    fn empty_output_is_an_error_not_an_all_clear() {
        // The old sidecar we may ship answers `update --check` with clap's
        // "unrecognized subcommand" and exit 2 — which is also the
        // update-available code. Silence must never read as "up to date".
        let got = parse_check_output(Some(0), b"", b"");
        assert!(!got.available);
        let err = got.error.expect("error");
        assert!(err.contains("printed nothing"), "{err}");
    }

    #[test]
    fn an_unknown_exit_code_surfaces_stderr() {
        let got = parse_check_output(
            Some(1),
            b"",
            b"error: failed to fetch the release index\n",
        );
        assert!(!got.available);
        assert_eq!(got.current, "");
        let err = got.error.expect("error");
        assert!(err.contains("code 1"), "{err}");
        assert!(err.contains("failed to fetch the release index"), "{err}");
    }

    #[test]
    fn a_child_killed_by_a_signal_is_reported_as_such() {
        // `ExitStatus::code()` is None for a signalled child.
        let got = parse_check_output(None, b"", b"");
        let err = got.error.expect("error");
        assert!(err.contains("killed"), "{err}");
    }

    #[test]
    fn a_non_zero_exit_with_no_stderr_still_says_something() {
        let got = parse_check_output(Some(1), b"", b"");
        let err = got.error.expect("error");
        assert!(err.contains("no reason on stderr"), "{err}");
    }

    #[test]
    fn the_old_sidecar_shape_names_the_real_cause() {
        // What `meshly-core-client` without an `update` subcommand actually
        // prints, and its clap exit code.
        let got = parse_check_output(
            Some(2),
            b"",
            b"error: unrecognized subcommand 'update'\n",
        );
        assert!(!got.available, "silence must not read as available");
        let err = got.error.expect("error");
        assert!(err.contains("unrecognized subcommand"), "{err}");
        assert!(err.contains("refresh binaries/"), "{err}");
    }

    #[test]
    fn the_contract_line_is_found_among_noise() {
        // Not required by the contract, but a log line on stdout must not turn
        // a good answer into an error.
        let stdout = b"WARNING: no minisign public key configured\ncurrent v0.1.0, latest v0.2.0\n";
        let got = parse_check_output(Some(2), stdout, b"");
        assert!(got.error.is_none(), "{:?}", got.error);
        assert_eq!(got.latest, "0.2.0");
    }

    #[test]
    fn long_stderr_is_truncated() {
        let stderr = "x".repeat(1000);
        let got = parse_check_output(Some(1), b"", stderr.as_bytes());
        let err = got.error.expect("error");
        // The message itself carries a prefix; only the stderr body is bounded.
        assert!(err.chars().count() < 500, "{}", err.chars().count());
        assert!(err.ends_with('…'));
    }

    #[tokio::test]
    async fn a_missing_binary_is_an_error_payload_not_a_panic() {
        // No real binary, no network: only the spawn-failure path.
        let got = check(Path::new("/nonexistent/meshly-core-client")).await;
        assert!(!got.available);
        assert!(got.error.unwrap().contains("could not start"));
    }
}
