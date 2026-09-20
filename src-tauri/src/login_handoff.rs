//! Loopback HTTP server for the auth handoff.
//!
//! Bridges the better-auth session from the system browser (where the user
//! completes Google / email login) back into the Tauri WebView. Instead of
//! registering a custom URL scheme with macOS Launch Services — which only
//! works once a real .app bundle with `CFBundleURLTypes` is installed, and
//! is a no-op in `tauri dev` / bare-binary runs — the Tauri side spins up
//! a one-shot HTTP server on `127.0.0.1:<random_port>` and the web flow
//! 302's the browser to `http://127.0.0.1:<port>/auth/callback?token=…`.
//!
//! The server reads the token out of the request-target, emits it as a
//! Tauri window event (`auth-handoff-token`) so the React layer can call
//! `exchangeHandoffToken`, then responds with a tiny "you can close this
//! tab" HTML page and drops the socket. 60s idle timeout matches the
//! server-side token TTL.
//!
//! Bound only to the loopback interface — same-machine processes can't
//! reach it from outside `127.0.0.1`, and the OS-assigned port is fresh
//! per call so collisions with anything already listening are impossible.

use std::time::Duration;

use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::timeout;

/// How long the loopback server waits for the browser to call back before
/// giving up. The web side's handoff token also expires at 60s, so longer
/// is pointless; the task just ends and drops the socket.
const LOOPBACK_TIMEOUT: Duration = Duration::from_secs(60);

/// Bound on the HTTP request we read off the wire. GET + headers fit well
/// under 4 KiB; anything larger is either malformed or hostile.
const REQUEST_BUF_BYTES: usize = 4096;

/// Tauri command exposed to the React layer. Returns the OS-assigned port
/// the loopback server is listening on; that port is then placed in the
/// login URL as `callback_port=…` so the web flow knows where to redirect
/// the browser once OAuth completes.
#[tauri::command]
pub async fn start_login_handoff(app: AppHandle) -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("bind loopback: {e:#}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("read local_addr: {e:#}"))?
        .port();
    log::info!("auth-handoff loopback listening on 127.0.0.1:{port}");

    tauri::async_runtime::spawn(async move {
        let (mut stream, _) = match timeout(LOOPBACK_TIMEOUT, listener.accept()).await {
            Ok(Ok(pair)) => pair,
            Ok(Err(e)) => {
                log::warn!("loopback accept failed: {e:#}");
                return;
            }
            Err(_) => {
                log::info!("loopback timed out waiting for browser callback");
                return;
            }
        };

        let Some(token) = read_token(&mut stream).await else {
            log::warn!("loopback request had no parseable token");
            let _ = write_response(&mut stream, 400, "missing token").await;
            return;
        };

        if let Err(e) = app.emit("auth-handoff-token", token) {
            log::warn!("emit auth-handoff-token: {e:#}");
        }
        // Browser shows the page so the user gets a "done" signal even if
        // their tab doesn't auto-close (Chrome blocks window.close from
        // non-script-opened tabs). Connection: close means the socket is
        // dropped right after the body.
        let _ = write_response(
            &mut stream,
            200,
            "<!doctype html><meta charset=\"utf-8\"><title>Login complete</title>\
             <body style=\"font:14px system-ui;text-align:center;padding-top:40vh;color:#222\">\
             <p>Signed in to meshly.link.</p>\
             <p style=\"opacity:.6\">You can close this tab and reopen meshly.</p>\
             </body>",
        )
        .await;
    });

    Ok(port)
}

/// Pull `?token=…` out of the request-target on the first request line.
/// We don't speak HTTP beyond the absolute minimum needed to extract that
/// one query parameter — no keep-alive, no body parsing, no validation of
/// header values. The token itself is generated server-side to be
/// alphanumeric, so URL decoding isn't required for it.
async fn read_token(stream: &mut TcpStream) -> Option<String> {
    let mut buf = vec![0u8; REQUEST_BUF_BYTES];
    let n = stream.read(&mut buf).await.ok()?;
    let request = std::str::from_utf8(&buf[..n]).ok()?;

    // First line: "GET /auth/callback?token=… HTTP/1.1"
    let first_line = request.lines().next()?;
    let mut parts = first_line.split_whitespace();
    let _method = parts.next()?;
    let target = parts.next()?;
    let query = target.split_once('?').map(|(_, q)| q)?;
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=')?;
        if k == "token" {
            return Some(v.to_string());
        }
    }
    None
}

async fn write_response(stream: &mut TcpStream, status: u16, body: &str) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        _ => "OK",
    };
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: text/html; charset=utf-8\r\n\
         Content-Length: {len}\r\n\
         Connection: close\r\n\
         \r\n\
         {body}",
        len = body.len(),
    );
    stream.write_all(response.as_bytes()).await?;
    stream.shutdown().await?;
    Ok(())
}