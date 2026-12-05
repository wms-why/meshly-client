/**
 * Thin wrapper over Tauri's `invoke` so feature code doesn't have to
 * import Tauri APIs directly. When run outside Tauri (Vite dev in a
 * browser), all calls throw — the dashboard renders a banner explaining
 * that the desktop shell is required.
 */

import { invoke as tauriInvoke } from '@tauri-apps/api/core'
import { listen as tauriListen, type UnlistenFn } from '@tauri-apps/api/event'
import { WebviewWindow } from '@tauri-apps/api/webviewWindow'

export interface IdentityInfo {
  nodeId: string
  identityPath: string
}

/**
 * Service kind as the engine understands it. The wire format has no
 * `kind` field — the *TOML table* an entry lands in is the encoding —
 * so this union drives which table the Rust side writes to:
 *   'ssh'    → [[ssh_forward]] (adds the login hint + keep-alive)
 *   'static' → [[consume]] (the engine bridges bytes either way)
 *   'tcp'    → [[consume]]
 */
export type ServiceKind = 'tcp' | 'static' | 'ssh'

export interface ConsumeInput {
  name: string
  local_bind: string
  shared_secret: string
}

export interface ConsumeSelection {
  key: string
  name: string
  kind: ServiceKind
  local_bind: string
  shared_secret: string
  /** SSH login hint. Only meaningful when `kind === 'ssh'`. */
  user?: string | null
  /** SSH keep-alive override in seconds. Only for `kind === 'ssh'`. */
  keepalive_secs?: number | null
  enabled: boolean
}

/** One SSH service this device publishes as `[[ssh]]`. */
export interface SshInput {
  name: string
  local_addr: string
  shared_secret: string
  user?: string | null
  keepalive_secs?: number | null
}

export interface SshSelection extends SshInput {
  enabled: boolean
}

export interface StaticInput {
  name: string
  root_dir: string
  allow_directory_listing: boolean
  shared_secret: string
}

export interface StaticSelection extends StaticInput {}

/**
 * Per-consumer runtime state from the engine's `--status` output.
 * `local_addr` is the address the listener actually bound, which is the
 * only way to learn the port when the config requested an ephemeral one.
 */
export interface ConsumerRuntime {
  state: 'idle' | 'dialing' | 'live' | 'failed'
  kind?: 'tcp' | 'ssh' | null
  mode?: 'direct' | 'relay' | null
  local_addr?: string | null
  last_attempt_at_ms?: number | null
  last_success_at_ms?: number | null
  last_error?: string | null
  forwarded_streams?: number
}

export interface LiveStatus {
  node_id: string
  expose: unknown[]
  static_services: Array<{
    name: string
    root_dir: string
    allow_directory_listing: boolean
  }>
  /** `[[ssh]]` rows this device publishes. */
  ssh: Array<{
    name: string
    local_addr: string
    user?: string | null
    keepalive_secs?: number | null
  }>
  consume: Array<{
    name: string
    local_bind: string
  }>
  /** `[[ssh_forward]]` rows this device forwards. */
  ssh_forward: Array<{
    name: string
    local_bind: string
    user?: string | null
    keepalive_secs?: number | null
  }>
  runtime?: {
    control?: Record<string, unknown>
    consumers?: Record<string, ConsumerRuntime>
  } | null
  running: boolean
}

export function isTauri(): boolean {
  return typeof (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== 'undefined'
}

function guard<T>(fn: () => Promise<T>): Promise<T> {
  if (!isTauri()) {
    return Promise.reject(new Error('Tauri shell not present (running in browser)'))
  }
  return fn()
}

export const ensureIdentity = () => guard<IdentityInfo>(() => tauriInvoke('ensure_identity'))

export const startClient = (
  consume: ConsumeInput[],
  staticServices: StaticInput[] = [],
  ssh: SshInput[] = [],
  sshForward: ConsumeInput[] = [],
) => guard<void>(() => tauriInvoke('start_client', { consume, staticServices, ssh, sshForward }))

export const stopClient = () => guard<void>(() => tauriInvoke('stop_client'))

export const clientStatus = () => guard<LiveStatus>(() => tauriInvoke('client_status'))

export const setConsumeEnabled = (selection: ConsumeSelection[]) =>
  guard<void>(() => tauriInvoke('set_consume_enabled', { selection }))

export const setStaticServices = (selection: StaticSelection[]) =>
  guard<void>(() => tauriInvoke('set_static_services', { selection }))

export const setSshServices = (selection: SshSelection[]) =>
  guard<void>(() => tauriInvoke('set_ssh_services', { selection }))

export const setAutostart = (enabled: boolean) =>
  guard<boolean>(() => tauriInvoke('set_autostart', { enabled }))

export const isAutostartEnabled = () => guard<boolean>(() => tauriInvoke('is_autostart_enabled'))

/**
 * Whether the bundled `meshly-core-client` is behind the latest release.
 *
 * `current` / `latest` are version strings without a leading `v` (`0.1.0`);
 * `latest` is empty when the check failed.
 */
export interface CoreUpdateCheck {
  current: string
  latest: string
  available: boolean
  error: string | null
}

/**
 * Report whether the bundled `meshly-core-client` is behind.
 *
 * `error` is data rather than a rejected promise: offline, a sidecar too old to
 * know `update`, and unreadable output are all normal outcomes the settings card
 * has to render.
 *
 * Read-only: this runs `<sidecar> update --check`, which never downloads and
 * never writes. The app cannot install a new core, because the binary sits
 * inside the signed bundle — an app release refreshes it.
 */
export const coreUpdateCheck = () => guard<CoreUpdateCheck>(() => tauriInvoke('core_update_check'))

/**
 * The `ssh` command a user should run against a forwarder, or null when
 * the engine hasn't reported a bound address yet.
 *
 * Mirrors `render_connect_hint` in the engine's `client::ssh`, so the
 * GUI and the engine's startup log never disagree about the port.
 */
export function sshConnectHint(localAddr: string | null | undefined, user?: string | null): string | null {
  if (!localAddr) return null
  const port = localAddr.slice(localAddr.lastIndexOf(':') + 1)
  if (!port || !/^\d+$/.test(port)) return null
  return user ? `ssh -p ${port} ${user}@127.0.0.1` : `ssh -p ${port} 127.0.0.1`
}

export async function onCoreStdout(cb: (line: string) => void): Promise<UnlistenFn> {
  return tauriListen<string>('core-stdout', (e) => cb(e.payload))
}

export async function onCoreStderr(cb: (line: string) => void): Promise<UnlistenFn> {
  return tauriListen<string>('core-stderr', (e) => cb(e.payload))
}

export async function onCoreStarted(cb: (pid: number) => void): Promise<UnlistenFn> {
  return tauriListen<number>('core-started', (e) => cb(e.payload))
}

export async function onCoreTerminated(cb: (code: number) => void): Promise<UnlistenFn> {
  return tauriListen<number>('core-terminated', (e) => cb(e.payload))
}

/** A pairing payload as reported by `meshly-core-client pair decode`. */
export interface PairingInfo {
  v: number
  /** Control-plane server NodeID. */
  srv: string
  /** Group token shared by every client in the group. */
  grp: string
  /** Service name to consume. */
  svc: string
  /** Per-service shared secret. */
  sec: string
  /** Suggested loopback bind, when the payload carried one. */
  bind?: string | null
  /** Human-readable label, when the payload carried one. */
  label?: string | null
}

/**
 * Decode a scanned or pasted pairing payload.
 *
 * The codec lives in `meshly-core-client`, so this shells out to the same
 * binary the sidecar uses rather than parsing here — one implementation of the
 * payload version and its validation rules, not two. Pass `image` for a
 * screenshot the user selected, or `payload` for text they pasted; never both.
 */
export async function decodePairing(input: {
  payload?: string
  image?: string
}): Promise<PairingInfo> {
  return tauriInvoke<PairingInfo>('decode_pairing', {
    payload: input.payload ?? null,
    image: input.image ?? null,
  })
}

/**
 * Read the launch token from a dsh host behind this machine's own
 * `[[consume]]` listener.
 *
 * Separate from `decodePairing` on purpose: a payload is imported once, while
 * the token is re-read whenever the tunnel comes back, because dsh mints a new
 * one whenever its Connection reloads. `localBind` must be loopback — the
 * command refuses anything else.
 */
export async function fetchDshLaunchToken(localBind: string, sharedSecret: string): Promise<string> {
  return tauriInvoke<string>('fetch_dsh_launch_token', { localBind, sharedSecret })
}

/**
 * Decode a QR from raw PNG/JPEG bytes.
 *
 * The camera path has no path to hand over — a canvas frame is bytes — so
 * Rust writes them to a scratch file, runs the sidecar's own `pair decode
 * --image`, and removes it. There is still exactly one QR decoder.
 */
export async function decodePairingImage(bytes: Uint8Array): Promise<PairingInfo> {
  return tauriInvoke<PairingInfo>('decode_pairing_image', { bytes: Array.from(bytes) })
}

/** Label for the window a dsh session opens, so repeat clicks reuse it. */
const DSH_WINDOW_LABEL = 'dsh-session'

/**
 * Open the dsh web UI for a service that is already tunnelled to `localBind`.
 *
 * The token is fetched first and folded into the URL, because dsh only accepts
 * it on `GET /` and exchanges it for a signed cookie before redirecting to a
 * clean URL. One window label per app keeps a second click focused rather than
 * stacking windows.
 *
 * `localBind` must be loopback: dsh's `/api` fence rejects a non-loopback
 * `Host`, and the Rust side refuses to dial one.
 */
export async function openDshSession(localBind: string, sharedSecret: string): Promise<void> {
  const token = await fetchDshLaunchToken(localBind, sharedSecret)
  const url = `${originOf(localBind)}/?token=${encodeURIComponent(token)}`
  // One label, so a repeat click reuses the window instead of stacking more.
  // This WebviewWindow has no navigation API, so "reuse" means close and
  // reopen — which is also the honest thing to do, since the token is fresh.
  const existing = await WebviewWindow.getByLabel(DSH_WINDOW_LABEL)
  if (existing !== null) await existing.close()
  new WebviewWindow(DSH_WINDOW_LABEL, {
    url,
    title: 'DeepSeek Harness',
    width: 1280,
    height: 860,
  })
}

/** `127.0.0.1:19093` → `http://127.0.0.1:19093`. */
function originOf(localBind: string): string {
  return `http://${localBind}`
}
