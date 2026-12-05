//! Tauri shell for meshly-client.
//!
//! Exposes a small set of Tauri commands that drive `meshly-core-client` as
//! a sidecar process. The React frontend talks to the Worker (`meshly.link`)
//! directly via fetch + cookies; it only talks to the Rust side for things
//! that need the host filesystem or process supervision:
//!
//! - `ensure_identity` — load or generate the iroh SecretKey
//! - `start_client` / `stop_client` — supervisor the sidecar
//! - `client_status` — read the live status JSON the sidecar writes
//! - `set_consume_enabled` — toggle entries then restart the sidecar
//! - `set_static_services` — update the list of published static folders
//! - `set_ssh_services` — update the list of published SSH servers
//! - `set_autostart` / `is_autostart_enabled` — proxy to plugin-autostart
//! - `core_update_check` — run `<sidecar> update --check`, read-only
//!
//! All other UI behaviour (login, listing devices, listing consumable
//! services, registering a device) is pure HTTP against `meshly.link`.

use std::sync::Arc;

use tauri::{Manager, State};
use tauri_plugin_autostart::ManagerExt;

pub mod client_toml;
pub mod core_update;
pub mod dsh_discovery;
pub mod identity;
pub mod login_handoff;
pub mod pairing;
pub mod supervisor;

use client_toml::{ConsumeInput, SshForwardInput, SshInput, StaticInput};
use core_update::CoreUpdateCheck;
use dsh_discovery::DiscoveryError;
use pairing::{PairError, PairingInfo};
use identity::{IdentityInfo, IdentityState};
use supervisor::{ConsumeSelection, LiveStatus, SshSelection, StaticSelection, Supervisor};

/// Wrapped in a Tauri-managed State; clone the Arcs in commands that need it.
pub struct AppState {
    pub identity: IdentityState,
    pub supervisor: Arc<Supervisor>,
}

#[tauri::command]
async fn ensure_identity(state: State<'_, AppState>) -> Result<IdentityInfo, String> {
    state.identity.ensure().map_err(|e| format!("{e:#}"))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn start_client(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    consume: Vec<ConsumeInput>,
    static_services: Vec<StaticInput>,
    ssh: Vec<SshInput>,
    ssh_forward: Vec<SshForwardInput>,
) -> Result<(), String> {
    state
        .supervisor
        .start(&app, consume, static_services, ssh, ssh_forward)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn stop_client(state: State<'_, AppState>) -> Result<(), String> {
    state
        .supervisor
        .stop()
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn client_status(state: State<'_, AppState>) -> Result<LiveStatus, String> {
    Ok(state.supervisor.status_snapshot().await)
}

#[tauri::command]
async fn set_consume_enabled(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    selection: Vec<ConsumeSelection>,
) -> Result<(), String> {
    state
        .supervisor
        .set_consume_enabled(&app, selection)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn set_static_services(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    selection: Vec<StaticSelection>,
) -> Result<(), String> {
    state
        .supervisor
        .set_static_services(&app, selection)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn set_ssh_services(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    selection: Vec<SshSelection>,
) -> Result<(), String> {
    state
        .supervisor
        .set_ssh_services(&app, selection)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    if enabled {
        manager.enable().map_err(|e| format!("{e:#}"))?;
    } else {
        manager.disable().map_err(|e| format!("{e:#}"))?;
    }
    manager.is_enabled().map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn is_autostart_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| format!("{e:#}"))
}

/// `core_update_check` — report whether the bundled core is behind.
///
/// Read-only by construction: it runs `<sidecar> update --check`, which prints
/// two version strings and never downloads or writes. The binary this app
/// supervises sits inside the signed app bundle, so replacing it is an app
/// release's job, not this command's (see `core_update.rs`). It spawns its own
/// short-lived process, so the supervised sidecar need not be running.
#[tauri::command]
async fn core_update_check(app: tauri::AppHandle) -> Result<CoreUpdateCheck, String> {
    let binary = supervisor::resolve_sidecar_path(&app).map_err(|e| format!("{e:#}"))?;
    Ok(core_update::check(&binary).await)
}

/// `decode_pairing` — turn a scanned or pasted pairing payload into its fields.
///
/// The payload is validated by `meshly-core-client pair decode`, not here: the
/// codec lives in the engine so this crate never holds a second copy of it.
#[tauri::command]
async fn decode_pairing(
    app: tauri::AppHandle,
    payload: Option<String>,
    image: Option<String>,
) -> Result<PairingInfo, String> {
    let binary = supervisor::resolve_sidecar_path(&app).map_err(|e| format!("{e:#}"))?;
    let result = match (payload, image) {
        (Some(text), None) => pairing::decode_text(&binary, &text).await,
        (None, Some(path)) => pairing::decode_image(&binary, std::path::Path::new(&path)).await,
        (Some(_), Some(_)) => {
            return Err("supply either a payload or an image, not both".to_string());
        }
        (None, None) => return Err(PairError::NoInput.to_string()),
    };
    result.map_err(|e| e.to_string())
}

/// `fetch_dsh_launch_token` — read the launch token from a dsh host reached
/// through this machine's own `[[consume]]` listener.
///
/// Separate from `decode_pairing` on purpose: a pairing payload is a one-time
/// import, while the token is re-read whenever the tunnel comes back, because
/// dsh mints a new one whenever its Connection reloads.
/// `decode_pairing_image` — decode a QR from raw PNG/JPEG bytes.
///
/// The webview can only hand over a camera frame or a picked file as bytes;
/// this writes them to a scratch path and reuses the binary's own `--image`
/// path so there is still exactly one decoder.
#[tauri::command]
async fn decode_pairing_image(
    app: tauri::AppHandle,
    bytes: Vec<u8>,
) -> Result<PairingInfo, String> {
    let binary = supervisor::resolve_sidecar_path(&app).map_err(|e| format!("{e:#}"))?;
    pairing::decode_image_bytes(&binary, &bytes)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn fetch_dsh_launch_token(
    local_bind: String,
    shared_secret: String,
) -> Result<String, String> {
    dsh_discovery::fetch_launch_token(&local_bind, &shared_secret)
        .await
        .map_err(|e: DiscoveryError| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Logging is fully owned by tauri-plugin-log (file + webview targets).
    // We deliberately don't init tracing-subscriber here: its default
    // `tracing-log` integration calls `log::set_logger` during init, which
    // collides with the `log` global that tauri-plugin-log installs later
    // and panics with "attempted to set a logger after the logging system
    // was already initialized".
    // Single-instance prevents a second `meshly-client` window from
    // spinning up when the user double-clicks the app icon while the
    // existing window is still focused. (Auth handoff no longer goes
    // through deep-link, so the `deep-link` feature flag is dropped.)
    #[cfg(desktop)]
    let builder = tauri::Builder::default().plugin(tauri_plugin_single_instance::init(
        |_app, argv, _cwd| {
            log::info!("secondary launch argv: {argv:?}");
        },
    ));
    #[cfg(mobile)]
    let builder = tauri::Builder::default();
    builder
        .plugin(tauri_plugin_shell::init())

        .plugin(tauri_plugin_fs::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::LogDir {
                        file_name: Some("meshly-client".into()),
                    },
                ))
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::Webview,
                ))
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--silent"]),
        ))
        .setup(|app| {
            let identity = IdentityState::new(&app.handle())
                .map_err(|e| format!("init identity: {e:#}"))?;
            let supervisor =
                Supervisor::new(&app.handle()).map_err(|e| format!("init supervisor: {e:#}"))?;
            app.manage(AppState {
                identity,
                supervisor,
            });
            // The auth handoff is loopback-only now: the React layer calls
            // `start_login_handoff` to spin up a one-shot HTTP server on
            // 127.0.0.1:<random_port>, opens meshly.link/login with that
            // port in the URL, and the web flow redirects the browser to
            // http://127.0.0.1:<port>/auth/callback?token=… once OAuth
            // completes. The HTTP handler in login_handoff.rs extracts
            // the token and emits `auth-handoff-token`; App.tsx listens
            // for that event and runs exchangeHandoffToken.
            //
            // No deep-link plugin, no .app bundle requirement, no
            // lsregister dance in dev.
            Ok(())
        })

        .invoke_handler(tauri::generate_handler![
            ensure_identity,
            start_client,
            stop_client,
            client_status,
            set_consume_enabled,
            set_static_services,
            set_ssh_services,
            set_autostart,
            is_autostart_enabled,
            login_handoff::start_login_handoff,
            core_update_check,
            decode_pairing,
            decode_pairing_image,
            fetch_dsh_launch_token,
        ])
        .run(tauri::generate_context!())
        .expect("error while running meshly-client");
}
