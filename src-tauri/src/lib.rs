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
//! - `set_autostart` / `is_autostart_enabled` — proxy to plugin-autostart
//!
//! All other UI behaviour (login, listing devices, listing consumable
//! services, registering a device) is pure HTTP against `meshly.link`.

use std::sync::Arc;

use tauri::{Emitter, Manager, State};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_deep_link::DeepLinkExt;

pub mod client_toml;
pub mod identity;
pub mod supervisor;

use client_toml::{ConsumeInput, StaticInput};
use identity::{IdentityInfo, IdentityState};
use supervisor::{ConsumeSelection, LiveStatus, StaticSelection, Supervisor};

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
async fn start_client(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    consume: Vec<ConsumeInput>,
    static_services: Vec<StaticInput>,
) -> Result<(), String> {
    state
        .supervisor
        .start(&app, consume, static_services)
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Logging is fully owned by tauri-plugin-log (file + webview targets).
    // We deliberately don't init tracing-subscriber here: its default
    // `tracing-log` integration calls `log::set_logger` during init, which
    // collides with the `log` global that tauri-plugin-log installs later
    // and panics with "attempted to set a logger after the logging system
    // was already initialized".
    // Single-instance is required for desktop deep-link delivery: when the
    // OS dispatches a meshly-client:// URL to a second launch, the
    // single-instance plugin forwards it to the running process via the
    // `deep-link` feature instead of starting a duplicate window.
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

        .plugin(tauri_plugin_deep_link::init())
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
            // Forward meshly-client:// URLs to the React layer. The web flow
            // ends with meshly.link 302'ing to meshly-client://auth/callback
            // ?token=… after the user has completed Google OAuth in the system
            // browser; the OS dispatches that URL to us via the deep-link
            // plugin and we re-emit it as a window-level event so App.tsx can
            // POST /api/auth/handoff/exchange and refresh the session.
            let app_handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    log::info!("deep-link received: {}", url);
                    if let Err(e) = app_handle.emit("meshly-client://auth/callback", url.to_string()) {
                        log::warn!("emit deep-link event: {e:#}");
                    }
                }
            });
             Ok(())
         })

        .invoke_handler(tauri::generate_handler![
            ensure_identity,
            start_client,
            stop_client,
            client_status,
            set_consume_enabled,
            set_static_services,
            set_autostart,
            is_autostart_enabled,
        ])
        .run(tauri::generate_context!())
        .expect("error while running meshly-client");
}
