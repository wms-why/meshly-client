# AGENTS.md — meshly-client

Guide for agents working in this repo (a git submodule of the meshly
umbrella; history lives in `wms-why/meshly-client`).

## What this is

A Tauri 2 desktop shell around the `meshly-core-client` P2P tunnel
binary (sidecar). The React + shadcn + Tailwind v4 UI starts and stops
the local client, shows identity/status, connects directly by NodeID,
serves static folders, and — optionally — signs in to `https://meshly.link`
to register this device and toggle cloud `[[consume]]` services.

## The invariant: client-shell is never gated by login

There are two layers, and the layering is the product:

| Layer          | What it does                                                                    | Needs sign-in? |
| -------------- | ------------------------------------------------------------------------------- | -------------- |
| **client-shell** | Wraps the sidecar: start/stop, identity, direct-connect by NodeID, static folders, settings, live status. | No — always. |
| **user-layer**   | Discovers NodeIDs shared with you (`/api/me/services`), manages own devices and grants. | Yes. |

A user with no account must still be able to paste a NodeID and have a
working tunnel in seconds. **Stop and check if a change** puts Login at
the top level, gates `<ServicesView>` / `<Overview>` on `readUser`, or
removes the "Direct connect by NodeID" card.

## Conventions

- **Tauri IPC** — every `meshly-core-client` interaction goes through
  `src/features/client/tauri.ts`. No direct `invoke()` elsewhere; new
  IPC commands get a typed wrapper there.
- **No session reads in client-shell** — `Overview`, `DirectConnectCard`,
  `StaticFolders`, `ClientStatus`, `SettingsView` must not import
  `useSession` / `getSession` or call `/api/me/*`. If a feature needs
  that, it belongs in the user-layer. Gate the user-layer at the
  *sidebar nav-list construction*, and never treat `/api/me/services`
  rows as the only toggleable source — the toggle pipeline merges
  `directConnections` + cloud rows before `startClient`.
- **localStorage** — UI state that must survive reloads goes through
  zustand `persist`. Existing keys: `meshly.enabled-services`,
  `meshly.direct-connections`, `meshly.locale`, `meshly.theme`.
- **Direct-connection IDs** — `direct-${nodeId.slice(0,8)}-${service}`,
  so they cannot collide with cloud `deviceId`s and the same
  `serviceKey(id, service)` lookup covers both.
- **Worker URL** — default `https://meshly.link` hard-coded in
  `src/lib/env.ts`; dev runs against `http://localhost:3000` via the
  committed `.env.development`. Override with
  `VITE_MESHLY_WEB_URL=http://127.0.0.1:3000 pnpm dev`.
- **No user/group/grant CRUD UI.** This app reads `/api/me/devices` and
  `/api/me/services`, registers a device, and toggles consume entries.
  Everything else lives in the meshly-web UI. Auth goes through the
  `api()` wrapper (`src/lib/api.ts`, `credentials: 'include'`); the only
  desktop-specific endpoints are `POST /api/auth/handoff/exchange` and
  `GET /api/auth/get-session`.
- **Rust ↔ TS boundary** — Tauri commands in `src-tauri/src/lib.rs` are
  the only surface React uses. Don't expose `meshly-core-common` types;
  serialise to JSON at the boundary.
- **Sidecar protocol** — `meshly-core-client` is spawned as
  `binaries/meshly-core-client-<host-triple> -c $APPCONFIG/meshly-core/client.toml`.
  Its `--status` JSON shape is the source of truth for stats.
- **Service kinds are a TOML *table*, not a field.** There is no `kind`
  key in `client.toml`: `expose` / `static` / `ssh` are provider tables,
  `consume` / `ssh_forward` are consumer tables, and the section *is* the
  encoding. `ConsumeSelection.kind` (`'tcp' | 'static' | 'ssh'`, in
  `src/features/client/tauri.ts`) is GUI-side only; the split happens in
  `Supervisor::set_consume_enabled`
  and in `splitConsume()` in `ServicesView.tsx`. Adding a kind means
  updating **both** splits plus `SERVICE_KINDS` in meshly-web — three
  independent copies of the same routing table.
- **All five tables share one service-name namespace.** A name used by
  two tables is rejected by both the GUI validator and the engine (both
  would claim ALPN `meshly-core/<name>`): `validate_root` in
  `client_toml.rs`, `validate_client` in the engine.
- **Every row needs a `shared_secret`.** Required on `[[consume]]`,
  `[[ssh_forward]]` and `[[ssh]]`, must match on both ends, and there is
  no exchange API — the GUI generates one per service (`SECRET_STORE` in
  `ServicesView.tsx` and `DirectConnectCard`) and shows it with a copy
  button. **Never** remove the copy affordance without replacing the
  exchange mechanism: without a matching secret the tunnel fails HMAC
  auth and the failure is opaque.
- **`client_toml.rs` is a hand-maintained mirror of
  `meshly-core-common::config`, not a dependency.** Both sides use
  `#[serde(deny_unknown_fields)]`, so drift in either direction is a hard
  load failure. When you touch the engine's config, update this file in
  the same change and verify with the real binary:
  `cargo build -p meshly-core-client`, then
  `meshly-core-client run -c <generated>.toml --status`.
- **Rebuild the sidecar after changing meshly-core.** `binaries/` holds a
  committed release binary, not a build script; a stale sidecar rejects a
  freshly written `client.toml` outright.
- **i18n** — `src/features/i18n/{locale.ts,provider.tsx,dictionaries/{en,zh}.ts}`.
  `en` defines the typed `Dict` (`Widen<typeof en>`); `zh` must satisfy it
  key-for-key — copy keys verbatim and translate, never invent sections.
  Use `t('section.key', { var })` for any user-visible string. A missing
  key returns the key itself, so gaps surface instead of silently
  falling back.
- **Theme** — three-mode toggle (`light`/`dark`/`system`) in
  `src/features/theme/`; `useTheme` toggles `.dark` on `<html>` and
  follows `prefers-color-scheme` in `system` mode. The anti-FOUC boot
  script in `index.html` mirrors the same logic — keep both in sync.
- **App icons** — build from `src-tauri/icons/icon-source.svg` via
  `pnpm tauri icon`. The source SVG must keep its ember background
  `<rect>` or the rasterised PNG/ICNS/ICO come out transparent.

## Login

Browser-based, never in-app: the topbar "Sign in" button asks Rust for a
loopback port, opens `meshly.link/login?client=meshly-client&callback_port=<port>`,
and the browser redirects back to `http://127.0.0.1:<port>/auth/callback?token=…`,
which `src-tauri/src/login_handoff.rs` turns into an `auth-handoff-token`
event that `App.tsx` exchanges for a session cookie in the WebView. The
app ships no in-app login UI and registers no `meshly-client://` scheme.
Load the `meshly-login-handoff` skill before changing anything in this
flow (`loginHandoff.ts`, `login_handoff.rs`, phase handling in `App.tsx`).

## Layout

`src/main.tsx` mounts the TanStack Router; `src/App.tsx` renders
`<ClientShell>` immediately and restores the session in the background.
Routes in `src/routes/` (`routeTree.gen.ts` is generated — never edit),
Rust in `src-tauri/src/`, Playwright specs in `e2e/`. Design tokens in
`src/styles/app.css` are copied from meshly-web.

## Commands

```bash
pnpm dev               # Vite :5173 — also auto-runs TanStack Router codegen
pnpm build             # tsc -b && vite build (produces dist/ for Tauri)
pnpm typecheck         # tsc --noEmit
pnpm test:e2e          # Playwright specs in e2e/*.spec.ts (boots its own vite with E2E=1)
pnpm test:e2e:ui       # same, with Playwright's UI mode
pnpm tauri dev         # Tauri shell + WebView (needs the sidecar in binaries/)
pnpm tauri build       # .app/.msi/.deb in src-tauri/target/release/bundle
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests
```

No unit-test runner is wired (`pnpm test` does not exist) and `eslint`
is not installed, so `pnpm lint` fails — verification is `typecheck` +
`test:e2e` today.

The Tauri shell needs a sidecar at
`binaries/meshly-core-client-$(rustc --print host-tuple)`. For local dev
either symlink (`ln -sf $(which meshly-core-client) binaries/...`) or
copy the release artifact there.

## Tests

E2E specs run via `pnpm test:e2e`. Vite is launched with `E2E=1`, which
swaps `@tauri-apps/plugin-shell` for a browser shim
(`e2e/shell-mock.ts`) that records the requested URL on
`window.__shellOpenCalls`; assert against that array instead of mocking
Tauri at the IPC layer. `pnpm tauri dev` is unaffected by the env-gated
shim. There is no harness for the Rust ↔ TS boundary — drive
`pnpm tauri dev` manually.

## Core updates are reported, never applied

`meshly-core-client update --check` prints one line — `current v0.1.0,
latest v0.2.0` — and exits `0` (up to date), `2` (an update exists) or `1`
(error). It never downloads and never writes. Preferences → *meshly-core*
runs exactly that command through `core_update_check`
(`src-tauri/src/core_update.rs`, wrapped as `coreUpdateCheck()` in
`src/features/client/tauri.ts`) and reports the verdict. It has a hard
20s timeout that kills the child, never retries, and spawns its own
process — the supervised sidecar does not have to be running.

The card is read-only **by contract**, not by caution:

- The sidecar lives inside the signed bundle
  (`bundle.externalBin` → `supervisor::resolve_sidecar_path`). Replacing a
  file in there invalidates the macOS signature.
- `binaries/` is refreshed by app releases; no runtime path writes it.
- `meshly-core-client update` applies to a *separately installed* CLI,
  not to this bundle. The card prints the command; nothing in the app
  can run it.

The exit code is the binary's own verdict, so it wins: exit `0`/`2` with
stdout that does not parse is reported as an error quoting the raw output,
never guessed from. A sidecar older than this build answers `update` with
clap's "unrecognized subcommand" and exit `2` — which is also the
update-available code — so silence must never read as "update available".

### Known gap: a real desktop updater

Nothing below exists, and the feature does not stub any of it:

- a release pipeline (`.github/workflows`) building and signing `.app` /
  `.msi` / `.AppImage`;
- a Tauri updater signing keypair;
- a `latest.json` endpoint on `meshly.link` for that pipeline to publish;
- `tauri-plugin-updater` wired into `src-tauri`.

Until then, shipping a newer core means an app release that refreshes
`binaries/`. Do not add `tauri-plugin-updater` on its own: with no
pipeline and no keypair it cannot verify or deliver anything.

## Open proposal (do not start)

[`docs/in-process-client.md`](./docs/in-process-client.md) — migrate from
the sidecar binary to an in-process Cargo path dep on
`meshly-core-client`. Decision recorded 2026-08-18: event stream +
`CancellationToken`, keep writing `client.toml` to disk. Blocked until
`meshly-core-client`'s CLI/main has been stable ~2 weeks on main.
