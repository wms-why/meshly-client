/**
 * Thin wrapper over Tauri's `invoke` so feature code doesn't have to
 * import Tauri APIs directly. When run outside Tauri (Vite dev in a
 * browser), all calls throw — the dashboard renders a banner explaining
 * that the desktop shell is required.
 */

import { invoke as tauriInvoke } from '@tauri-apps/api/core'
import { listen as tauriListen, type UnlistenFn } from '@tauri-apps/api/event'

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
