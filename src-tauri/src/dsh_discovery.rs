//! Fetch a DSH launch token from a `@deepseek-ai/dsh-meshly` discovery route
//! reached through this machine's own `[[consume]]` listener.
//!
//! ## Why this runs on the Rust side
//!
//! The frontend cannot do this fetch. The React app is served from the Tauri
//! origin, so `http://127.0.0.1:<port>/meshly/dsh.json` is cross-origin: the
//! discovery route answers no CORS headers and rejects the preflight, and it
//! deliberately must not — that route hands out a token worth remote code
//! execution, so it is not something a random web page may read.
//!
//! ## Why the HTTP client is hand-rolled
//!
//! The target is always `http://127.0.0.1:<port>` — plain HTTP, loopback only,
//! no redirects, no keep-alive reuse. That is a small enough subset of HTTP/1.1
//! to write directly on the `tokio` runtime already in this crate, and it
//! avoids pulling a TLS stack into the app for a request that can never leave
//! the machine. If this ever needs to talk to a real host, replace it with
//! `reqwest` rather than widening this parser.

use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

/// Path the plugin registers by default.
pub const DISCOVERY_PATH: &str = "/meshly/dsh.json";
/// Header the plugin authenticates the discovery request with.
pub const SECRET_HEADER: &str = "x-meshly-secret";
/// Package identity the payload must claim before we trust its token.
const EXPECTED_PLUGIN: &str = "@deepseek-ai/dsh-meshly";
/// A discovery response is a small JSON object; anything larger is not ours.
const MAX_RESPONSE_BYTES: usize = 64 * 1024;
/// Bound on connect + write + read so a wedged listener cannot hang the UI.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

/// Only the fields this client acts on.
///
/// The plugin serialises camelCase, matching the rest of dsh's `/api` payloads.
#[derive(Debug, Deserialize)]
struct DiscoveryPayload {
    plugin: String,
    // Present in the payload but not acted on here; declaring them keeps the
    // shape honest rather than letting serde silently ignore the rest.
    #[serde(default)]
    #[allow(dead_code)]
    stage: u32,
    #[serde(default)]
    #[allow(dead_code)]
    service: String,
    #[serde(rename = "launchToken")]
    launch_token: String,
}

/// Everything that can go wrong, phrased for a UI toast rather than a log line.
#[derive(Debug, thiserror::Error)]
pub enum DiscoveryError {
    #[error("`{0}` is not a loopback address; the dsh tunnel must bind 127.0.0.1")]
    NotLoopback(String),
    #[error("`{0}` is not a valid host:port")]
    BadAddress(String),
    #[error("the dsh tunnel is not listening on {0}")]
    Unreachable(String),
    #[error("the dsh discovery route did not answer in time")]
    Timeout,
    #[error("unexpected response from the dsh discovery route (HTTP {0})")]
    Status(u16),
    /// The inner message is the whole point of this variant: every caller
    /// constructs it with a sentence aimed at the operator (a wrong secret, an
    /// unconfigured host, a foreign payload), and those distinctions are what
    /// tell someone whether to fix their secret, their config, or their scan.
    #[error("{0}")]
    Malformed(String),
}

/// Reject anything that is not loopback, mirroring the plugin's own invariant.
///
/// A non-loopback bind would put the DSH UI — and therefore its 30-day cookie —
/// on a network. Refusing here means the mistake surfaces in the UI rather than
/// silently widening exposure.
fn loopback_addr(bind: &str) -> Result<SocketAddr, DiscoveryError> {
    let addr: SocketAddr = bind
        .parse()
        .map_err(|_| DiscoveryError::BadAddress(bind.to_string()))?;
    let ok = match addr.ip() {
        IpAddr::V4(v4) => v4.is_loopback(),
        IpAddr::V6(v6) => v6.is_loopback(),
    };
    if ok {
        Ok(addr)
    } else {
        Err(DiscoveryError::NotLoopback(bind.to_string()))
    }
}

/// Perform the discovery GET and return the launch token.
pub async fn fetch_launch_token(bind: &str, secret: &str) -> Result<String, DiscoveryError> {
    if secret.is_empty() {
        return Err(DiscoveryError::Malformed(
            "no shared secret is stored for this service".into(),
        ));
    }
    let addr = loopback_addr(bind)?;
    let (host_header, port) = (addr.ip().to_string(), addr.port());

    tokio::time::timeout(REQUEST_TIMEOUT, exchange(addr, &host_header, port, secret))
        .await
        .map_err(|_| DiscoveryError::Timeout)?
}

/// One request/response round trip.
async fn exchange(
    addr: SocketAddr,
    host_header: &str,
    port: u16,
    secret: &str,
) -> Result<String, DiscoveryError> {
    let mut stream = TcpStream::connect(addr)
        .await
        .map_err(|_| DiscoveryError::Unreachable(format!("127.0.0.1:{port}")))?;
    // Deliberately no `Accept-Encoding`.
    //
    // `dsh-host-webserver` can be configured with `compression: gzip`, and
    // `application/json` is one of the compressible types it wraps. This client
    // cannot decode gzip, so advertising support would silently yield a body it
    // cannot parse. Not sending the header is the contract — do not "fix" this
    // by adding it.
    let request = format!(
        "GET {DISCOVERY_PATH} HTTP/1.1\r\n\
         Host: {host_header}:{port}\r\n\
         {SECRET_HEADER}: {secret}\r\n\
         Accept: application/json\r\n\
         Connection: close\r\n\r\n"
    );
    stream
        .write_all(request.as_bytes())
        .await
        .map_err(|_| DiscoveryError::Unreachable(format!("127.0.0.1:{port}")))?;

    let mut raw = Vec::with_capacity(4096);
    let mut chunk = [0_u8; 4096];
    loop {
        let read = stream
            .read(&mut chunk)
            .await
            .map_err(|_| DiscoveryError::Malformed("connection reset before the body completed".into()))?;
        if read == 0 {
            break;
        }
        raw.extend_from_slice(&chunk[..read]);
        if raw.len() > MAX_RESPONSE_BYTES {
            return Err(DiscoveryError::Malformed(format!(
                "response exceeded {MAX_RESPONSE_BYTES} bytes"
            )));
        }
    }
    parse(&raw)
}

/// Split an HTTP/1.1 response and pull the token out of the body.
///
/// The framing is checked rather than assumed. Reading to EOF and hoping the
/// body is bare JSON works only while the server sends `Content-Length`; a
/// streaming or chunked response would parse as garbage instead of failing, so
/// both alternatives are rejected out loud.
fn parse(raw: &[u8]) -> Result<String, DiscoveryError> {
    let text = String::from_utf8_lossy(raw);
    let (head, body) = text
        .split_once("\r\n\r\n")
        .ok_or_else(|| DiscoveryError::Malformed("no header terminator".into()))?;

    let status_line = head.lines().next().unwrap_or_default();
    let status: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse().ok())
        .ok_or_else(|| DiscoveryError::Malformed(format!("unreadable status line {status_line:?}")))?;
    match status {
        200 => {}
        401 => return Err(DiscoveryError::Malformed(
            "the dsh host rejected the shared secret".into(),
        )),
        503 => return Err(DiscoveryError::Malformed(
            "the dsh host has not finished configuring meshly-dsh".into(),
        )),
        other => return Err(DiscoveryError::Status(other)),
    }

    if head
        .lines()
        .any(|l| l.to_ascii_lowercase().starts_with("transfer-encoding:"))
    {
        return Err(DiscoveryError::Malformed(
            "the dsh discovery route used a chunked or streamed body, which this client does not read".into(),
        ));
    }
    let length_ok = head.lines().any(|l| {
        let Some((name, value)) = l.split_once(':') else {
            return false;
        };
        name.trim().eq_ignore_ascii_case("content-length")
            && value.trim().parse::<usize>().is_ok_and(|n| n <= MAX_RESPONSE_BYTES)
    });
    if !length_ok {
        return Err(DiscoveryError::Malformed(
            "the dsh discovery route sent no usable Content-Length".into(),
        ));
    }
    if head.to_ascii_lowercase().contains("content-encoding:") {
        return Err(DiscoveryError::Malformed(
            "the dsh discovery route encoded its body, which this client does not decode".into(),
        ));
    }


    let payload: DiscoveryPayload = serde_json::from_str(body.trim())
        .map_err(|e| DiscoveryError::Malformed(format!("body is not a discovery payload: {e}")))?;
    if payload.plugin != EXPECTED_PLUGIN {
        return Err(DiscoveryError::Malformed(format!(
            "payload came from {}, not {EXPECTED_PLUGIN}",
            payload.plugin
        )));
    }
    if payload.launch_token.is_empty() {
        return Err(DiscoveryError::Malformed(
            "payload carries no launch token".into(),
        ));
    }
    Ok(payload.launch_token)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Serve one canned response, then close.
    async fn serve_once(response: &'static str) -> SocketAddr {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = [0_u8; 2048];
            let _ = socket.read(&mut buf).await;
            let _ = socket.write_all(response.as_bytes()).await;
            let _ = socket.shutdown().await;
        });
        addr
    }

    fn ok_body(token: &str) -> String {
        let body = format!(
            "{{\"plugin\":\"{EXPECTED_PLUGIN}\",\"stage\":1,\"service\":\"dsh\",\"launchToken\":\"{token}\"}}"
        );
        response(200, "OK", "application/json", &body)
    }

    /// A minimally well-formed HTTP/1.1 response.
    fn response(code: u16, reason: &str, content_type: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {code} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
    }

    #[test]
    fn rejects_non_loopback_binds() {
        assert!(loopback_addr("127.0.0.1:19093").is_ok());
        assert!(loopback_addr("[::1]:19093").is_ok());
        assert!(matches!(
            loopback_addr("0.0.0.0:19093"),
            Err(DiscoveryError::NotLoopback(_))
        ));
        assert!(matches!(
            loopback_addr("192.168.1.10:19093"),
            Err(DiscoveryError::NotLoopback(_))
        ));
        assert!(matches!(
            loopback_addr("not-an-address"),
            Err(DiscoveryError::BadAddress(_))
        ));
    }

    #[test]
    fn parses_a_good_payload() {
        let raw = ok_body("tok-123");
        assert_eq!(parse(raw.as_bytes()).unwrap(), "tok-123");
    }

    #[test]
    fn rejects_a_foreign_payload() {
        let raw = "HTTP/1.1 200 OK\r\n\r\n{\"plugin\":\"somebody-else\",\"launchToken\":\"t\"}";
        assert!(matches!(parse(raw.as_bytes()), Err(DiscoveryError::Malformed(_))));
    }

    #[test]
    fn rejects_an_empty_token() {
        let raw = ok_body("");
        assert!(matches!(parse(raw.as_bytes()), Err(DiscoveryError::Malformed(_))));
    }

    #[test]
    fn surfaces_401_and_503_distinctly() {
        let denied = response(401, "Unauthorized", "application/json", "{}");
        assert!(parse(denied.as_bytes()).unwrap_err().to_string().contains("shared secret"));
        let unset = response(503, "Service Unavailable", "application/json", "{}");
        assert!(parse(unset.as_bytes()).unwrap_err().to_string().contains("configuring"));
        let other = response(500, "Internal Server Error", "application/json", "{}");
        assert!(matches!(parse(other.as_bytes()), Err(DiscoveryError::Status(500))));
    }

    #[test]
    fn rejects_a_truncated_response() {
        assert!(matches!(
            parse(b"HTTP/1.1 200 OK\r\nno terminator"),
            Err(DiscoveryError::Malformed(_))
        ));
    }

    /// A streamed or chunked body would otherwise be read as if it were the
    /// payload itself, failing somewhere far from the real cause.
    #[test]
    fn rejects_a_chunked_body() {
        let raw = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n";
        let err = parse(raw.as_bytes()).unwrap_err();
        assert!(err.to_string().contains("chunked"));
    }

    #[test]
    fn rejects_an_encoded_body() {
        // Any non-empty body; the header is what is under test.
        let raw = response(200, "OK", "application/json", "{}")
            .replace("Content-Length: 2", "Content-Encoding: gzip\r\nContent-Length: 2");
        let err = parse(raw.as_bytes()).unwrap_err();
        assert!(err.to_string().contains("encoded"));
    }

    #[test]
    fn rejects_a_body_with_no_usable_length() {
        let raw = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{}";
        assert!(parse(raw.as_bytes()).unwrap_err().to_string().contains("Content-Length"));
    }

    #[tokio::test]
    async fn round_trips_over_a_real_socket() {
        let addr = serve_once(Box::leak(ok_body("tok-live").into_boxed_str())).await;
        let token = fetch_launch_token(&addr.to_string(), "s3cr3t").await.unwrap();
        assert_eq!(token, "tok-live");
    }

    #[tokio::test]
    async fn refuses_to_call_a_non_loopback_target() {
        // 0.0.0.0 is never dialled; the address is refused before any I/O.
        let err = fetch_launch_token("0.0.0.0:19093", "s").await.unwrap_err();
        assert!(matches!(err, DiscoveryError::NotLoopback(_)));
    }

    #[tokio::test]
    async fn requires_a_secret() {
        let err = fetch_launch_token("127.0.0.1:19093", "").await.unwrap_err();
        assert!(matches!(err, DiscoveryError::Malformed(_)));
    }
}