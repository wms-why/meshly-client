# In-process meshly-core-client

> **Status**: proposal — recorded 2026-08-18, not yet implemented.
> Wait for `meshly-core-client` CLI/main to stabilize before starting.

## TL;DR

Replace the **sidecar** model (`binaries/meshly-core-client-<triple>` spawned
via `tokio::process::Command`) with an **in-process** model: turn
`meshly-core-client` into a `lib + bin` crate and link it into `src-tauri`
via Cargo `path = ...`.

Goal: lower the barrier for new contributors — one Rust workspace, one
`pnpm tauri dev`, no symlink dance, no `externalBin`, no target triple
plumbing.

## Current architecture (sidecar)

```
meshly-client (Tauri WebView, React UI)
        │  Tauri IPC: invoke('start_client' | 'stop_client' | ...)
        ▼
meshly-client (Rust, src-tauri)
   lib.rs          — Tauri command surface
   supervisor.rs   — tokio Mutex<Option<SidecarHandle<Child>>>
   client_toml.rs  — RootConfig serialisation
   identity.rs     — iroh SecretKey load/generate
        │  tokio::process::Command + -c client.toml
        │  stdout/stderr piped → 'core-stdout' / 'core-stderr' events
        │  status.json polled every 500ms
        ▼
meshly-core-client (sidecar binary, Rust)
   bin/meshly-core-client-<host-triple>   (~12 MB, in bundle Resources/)
```

### IPC channels in use today

| Direction    | Mechanism                         | File / symbol                              |
| ------------ | --------------------------------- | ------------------------------------------ |
| GUI → core   | TOML config                       | `$APPCONFIG/meshly-core/client.toml`       |
| core → GUI   | JSON status, polled               | `$APPCONFIG/meshly-core/status.json`       |
| core → GUI   | stdout / stderr line stream       | `core-stdout` / `core-stderr` Tauri events |
| GUI → identity | iroh SecretKey (meshly-core-common)| `identity.rs` (already a path-dep)         |

## Proposed architecture (in-process)

```
meshly-client (Tauri WebView, React UI)
        │  Tauri IPC
        ▼
meshly-client (Rust, src-tauri)
   lib.rs          — Tauri commands (unchanged surface)
   supervisor.rs   — tokio JoinHandle<RunOutcome> + watch<Status>
   client_toml.rs  — unchanged
   identity.rs     — unchanged (already a meshly-core-common dep)
        │  tokio::spawn(meshly_core_client::run(cfg, cancel, event_tx))
        ▼
meshly-core-client (library, in same process)
   pub async fn run(
       RootConfig,
       CancellationToken,
       mpsc::Sender<ClientEvent>,
   ) -> Result<()>
```

### IPC after the refactor

| Direction   | Mechanism                                | Type-safe? |
| ----------- | ---------------------------------------- | ---------- |
| GUI → core  | `RootConfig` value passed by reference   | yes        |
| core → GUI  | `mpsc::Receiver<ClientEvent>` (stream)   | yes        |
| core → GUI  | `tracing` events → tauri-plugin-log       | yes        |
| GUI → core  | `CancellationToken::cancel()` for stop   | yes        |
| GUI → core  | Tauri commands (start/stop/set_*)        | yes        |

Eliminates: TOML roundtrip, 500 ms JSON polling, stdout parsing, file IO.

## Why this is a good idea

1. **Lower contribution barrier.** New contributors run `pnpm tauri dev`
   and that's it. No need to know about Tauri's `externalBin`,
   `target_triple`, or where to symlink a sidecar.
3. **Easier debugging.** One process, one stack trace, one `RUST_BACKTRACE`.
   The current sidecar binary emits structured logs but the GUI only sees
   them as plain strings after a JSON parse.
4. **Lighter distribution.** Drop `meshly-core-client-<triple>` from the
   bundle (~12 MB on macOS).
5. **Precedent already set.** `identity.rs` and `client_toml.rs` already
   link `meshly-core-common` via Cargo path. This just extends the same
   pattern to `meshly-core-client`.
6. **Cross-platform parity preserved.** All three OSes still ship one
   `.app` / `.msi` / `.deb`. The current sidecar handles platform
   differences by per-triple binaries; in-process removes that whole class
   of bugs (Windows signing, macOS Gatekeeper, Linux library paths).
7. **Tests unify.** `meshly-core-client` unit tests run as part of
   `cargo test --workspace` from the umbrella root, no separate test
   command needed.

## Trade-offs to acknowledge

### 1. Build cost — biggest concern

Today `src-tauri/Cargo.toml` is lightweight (tokio, serde, toml, dirs).
Linking `meshly-core-client` pulls in the entire iroh / quinn / rustls /
tokio stack transitively.

- First `pnpm tauri dev` after the change: noticeably slower (5–10 min
  once-off while crates warm up).
- Incremental builds: Rust caches transitive deps well, so day-to-day
  cost is small.
- CI: needs to keep `target/` warm or accept longer pipelines.

**Mitigation**: document the dependency. Add a CI cache step for
`~/.cargo/registry` and `src-tauri/target/`.

### 2. Path coupling between repos

`src-tauri/Cargo.toml` will need:

```toml
meshly-core-client = { path = "../../meshly-core/crates/client" }
meshly-core-common = { path = "../../meshly-core/crates/common" }
```

This hardens the implicit "meshly-core lives as a sibling" assumption
that's already documented in `meshly/CLAUDE.md`. Two ways to make it
robust:

- **(a)** Document the sibling layout in `meshly-client/README.md` and
  add a `pnpm tauri dev` smoke test that fails fast with a clear message
  if `../../meshly-core` is missing.
- **(b)** Promote `meshly-core` to a git submodule of `meshly-client`
  (currently it's only a submodule of the umbrella `meshly/` repo).

Recommendation: start with (a), revisit if `meshly-client` ever needs to
be cloned standalone.

### 3. Process isolation loss

Today: if `meshly-core-client` segfaults, Tauri survives and pops an
error dialog. After: a panic in `client::run()` takes the WebView down
with it.

**Mitigation**: in `supervisor.rs`, replace `Mutex<Option<SidecarHandle>>`
with `JoinHandle<RunOutcome>` + a small supervisor loop:

```rust
loop {
    let handle = tokio::spawn(client::run(cfg.clone(), status_tx.clone()));
    match handle.await {
        Ok(Ok(())) => break,           // graceful stop (stop_client called)
        Ok(Err(e)) => log error,       // recover: restart, backoff
        Err(join_err) => log panic,    // child panicked; restart
    }
}
```

This is **simpler** than the current sidecar supervision, which has to
handle cross-process signals.

## Migration plan

### Step 1 — Split `meshly-core-client` into `lib + bin`

`meshly-core/crates/client/Cargo.toml`:

```toml
[lib]
name = "meshly_core_client"
path = "src/lib.rs"

[[bin]]
name = "meshly-core-client"
path = "src/main.rs"
```

Move the body of `main.rs` (currently `fn main() -> Result<()>` with
`tokio::main`) into `src/lib.rs`:

```rust
pub async fn run(
    config: RootConfig,
    cancel: CancellationToken,
    events: mpsc::Sender<ClientEvent>,
) -> Result<()> { /* existing main body, sans arg parsing */ }
```

`main.rs` shrinks to: parse argv → load config → build a
`CancellationToken`, a bounded `mpsc::channel(256)`, then either
`block_on(run(cfg, cancel, events))` or spawn `run` on a `tokio::spawn`
and `while let Some(ev) = events.recv().await { println!("{ev:?}") }`.
The CLI binary is still usable for local debugging and for any
non-Tauri consumer.

**Add `tokio-util` to `meshly-core-client`'s deps** for
`CancellationToken`. Bump the channel buffer to a sensible default
(`256`) — covers bursts of `ServiceUp`/`ServiceDown` events without
back-pressuring the lib's accept loop.

### Step 2 — Add Cargo path deps to `src-tauri`

`meshly-client/src-tauri/Cargo.toml`:

```toml
meshly-core-client = { path = "../../meshly-core/crates/client" }
meshly-core-common = { path = "../../meshly-core/crates/common" }
```

(Check whether `meshly-core-common` is already pulled transitively
through `meshly-core-client`; if not, add it explicitly.)

### Step 3 — Rewrite `supervisor.rs`

- Replace `SidecarHandle { _child: Child }` with `JoinHandle<Result<()>>`
  plus a stored `CancellationToken` (created at `start`, cancelled at
  `stop`).
- Replace `tokio::process::Command::new(sidecar_bin).spawn()` with
  `tokio::spawn(meshly_core_client::run(cfg, cancel.clone(), events_tx))`.
- Replace the 500 ms `status.json` polling task with a single
  `tokio::spawn` that drains `events_rx` and:
    - on `ClientEvent::StatusUpdated { .. }` → updates `Arc<Mutex<LiveStatus>>`
      (the existing snapshot model the frontend already polls);
    - on `ClientEvent::ServiceUp/Down/Error { .. }` → emits the existing
      `core-stdout` / `core-stderr` Tauri events so log lines on the UI
      keep working without changes;
    - on `ClientEvent::Log(line)` → same forwarding path.
- Delete the stdout/stderr `BufReader` tasks (no child process anymore).
- Delete `resolve_sidecar_path()`.
- `stop()` calls `cancel.cancel()` then `child_handle.await` so the lib
  has a chance to close iroh endpoints cleanly before we drop the
  supervisor's state.
- **Keep writing `client.toml` to disk** in `start()` (debugging). Pass
  the parsed `RootConfig` directly to `run()`. Add a `--dump-config`
  flag to the CLI binary as a follow-up so the file format stays
  inspectable without going through the lib.
- Keep the public method signatures (`start`, `stop`, `status_snapshot`,
  `set_consume_enabled`, `set_static_services`) unchanged so `lib.rs` is
  untouched.

### Step 4 — Clean up bundle config

`tauri.conf.json`:

```diff
-    "externalBin": ["../binaries/meshly-core-client"],
```

`meshly-client/.gitignore`:

```
binaries/meshly-core-client-*
!binaries/.gitkeep
```

Remove the symlink / copy instructions from `meshly-client/CLAUDE.md`
and the README. Update CLAUDE.md's "Commands" section.

### Step 5 — Verify

- `cargo test --workspace` from the umbrella root covers both sides.
- `pnpm tauri dev` boots the GUI and the in-process client without
  needing a separate binary.
- Status counters in the React UI update at the same cadence as before
  (the lib owns its own refresh interval).
- No regressions in `pnpm tauri build` for all three targets.

## When to start

**After** the current `meshly-core-client` work on `--status` schema and
`static` service kind (see `drizzle/0019_static_service_kind.sql`) lands
on main. The library API boundary depends on what's in `LiveStatus`
and how services are configured — those shapes need to settle first.

Suggested gate: when `meshly-core/crates/client/src/main.rs` has gone two
weeks without a public function signature change, the library API is
stable enough to extract.

## Decisions (locked in 2026-08-18)

| # | Question                                       | Decision                                   |
| - | ---------------------------------------------- | ------------------------------------------ |
| 1 | Status event model                             | **Event stream** (`mpsc::Sender<ClientEvent>`) |
| 2 | Graceful shutdown                              | **`CancellationToken`**, awaited on stop   |
| 3 | `client.toml` on disk                          | **Keep writing it** for debugging          |

### Event API sketch

The lib exposes one channel and one cancellation primitive; the
supervisor is responsible for translating events into whatever the
frontend expects today. A first sketch of the public types (will firm
up when Step 1 is implemented):

```rust
// meshly-core-client/src/lib.rs
use tokio::{sync::{mpsc, watch}, sync::CancellationToken};
use meshly_core_common::RootConfig;

/// What the running client emits. Supervisor maps each variant onto
/// existing Tauri events / status snapshots.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ClientEvent {
    /// Periodic full snapshot — replaces today's status.json read.
    /// Cadence owned by the lib (e.g. every 1 s).
    StatusUpdated {
        node_id: String,
        expose: Vec<ExposeInfo>,
        static_services: Vec<StaticServiceInfo>,
        consume: Vec<ConsumeInfo>,
    },
    /// A consume/expose/static service finished initialising.
    ServiceUp { kind: ServiceKind, name: String },
    /// A consume/expose/static service went down (peer disconnect, error).
    ServiceDown { kind: ServiceKind, name: String, reason: String },
    /// A structured error the lib wants the UI to surface (auth fail,
    /// invalid peer ticket, quota exceeded, etc.). Not for routine logs.
    Error { kind: ErrorKind, message: String },
    /// Free-form log line — supervisor forwards as `core-stderr`.
    /// Kept as an explicit variant (not stdout/stderr capture) so
    /// in-process tests don't need a tracing-to-string bridge.
    Log { level: LogLevel, line: String },
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ServiceKind { Expose, Consume, Static }

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorKind {
    IdentityLoad,
    ConfigInvalid,
    EndpointConnect,
    PeerAuth,
    Internal,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LogLevel { Debug, Info, Warn, Error }

/// Long-running client. Returns on graceful shutdown
/// (cancel token tripped) or on an unrecoverable error.
pub async fn run(
    config: RootConfig,
    cancel: CancellationToken,
    events: mpsc::Sender<ClientEvent>,
) -> Result<()> {
    todo!("see meshly-core-client repo")
}
```

### Cancellation flow

```rust
// meshly-client/src-tauri/src/supervisor.rs (sketch)
pub async fn start(&self, app: &AppHandle, ...) -> Result<()> {
    self.stop().await?;                                  // graceful stop first

    // Persist TOML for debugging (kept per Decision #3).
    let toml = build_toml(&self.identity_key_path, &consume, &[], &static_services)?;
    std::fs::write(&self.toml_path, &toml)?;
    let config: RootConfig = toml::from_str(&toml)?;

    let cancel = CancellationToken::new();
    let (events_tx, mut events_rx) = mpsc::channel::<ClientEvent>(256);

    let cancel_for_handle = cancel.clone();
    let cfg_for_handle = cfg;
    let handle = tokio::spawn(async move {
        meshly_core_client::run(cfg_for_handle, cancel_for_handle, events_tx).await
    });

    // Drain events: update LiveStatus snapshot + emit Tauri events.
    tokio::spawn(async move {
        while let Some(ev) = events_rx.recv().await {
            match ev {
                ClientEvent::StatusUpdated { .. } => { /* update snapshot */ }
                ClientEvent::Log { level, line } => {
                    let _ = app.emit("core-stderr", line);
                }
                other => { let _ = app.emit("core-stdout", format!("{other:?}")); }
            }
        }
    });

    *self.handle.lock().await = Some(SupervisorHandle { cancel, handle });
    Ok(())
}

pub async fn stop(&self) -> Result<()> {
    let mut guard = self.handle.lock().await;
    if let Some(SupervisorHandle { cancel, handle }) = guard.take() {
        cancel.cancel();           // signal graceful exit first
        let _ = handle.await;       // then wait — bounded by lib's shutdown timeout
    }
    Ok(())
}
```

### Frontend impact

Zero changes required. The supervisor keeps emitting the same Tauri
events (`core-started`, `core-stdout`, `core-stderr`, `client_status`)
that the React layer already subscribes to. The new event variants
(`ServiceUp/Down/Error/Log`) are additive — they show up in the existing
log panes as text, and can later be wired into a richer notification
UI without a second migration.

## References

- `meshly/CLAUDE.md` — umbrella repo layout, sibling requirement.
- `meshly-client/CLAUDE.md` — current sidecar instructions.
- `meshly-client/src-tauri/src/supervisor.rs` — the surface that changes.
- `meshly-core/crates/client/` — the crate that becomes `lib + bin`.