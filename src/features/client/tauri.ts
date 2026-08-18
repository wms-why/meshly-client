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

export interface ConsumeInput {
  name: string
  local_bind: string
  target_node_id: string
}

export interface ConsumeSelection {
  key: string
  name: string
  kind: 'tcp' | 'static'
  local_bind: string
  target_node_id: string
  enabled: boolean
}

export interface StaticInput {
  name: string
  root_dir: string
  allow_directory_listing: boolean
  shared_secret: string
}

export interface StaticSelection extends StaticInput {}

export interface LiveStatus {
  node_id: string
  expose: unknown[]
  static_services: Array<{
    name: string
    root_dir: string
    allow_directory_listing: boolean
  }>
  consume: Array<{
    name: string
    local_bind: string
    target_node_id: string
    stats?: {
      bytes_in: number
      bytes_out: number
      active_conns: number
      total_conns: number
      uptime_secs: number
    } | null
  }>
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

export const startClient = (consume: ConsumeInput[], staticServices: StaticInput[] = []) =>
  guard<void>(() => tauriInvoke('start_client', { consume, staticServices }))

export const stopClient = () => guard<void>(() => tauriInvoke('stop_client'))

export const clientStatus = () => guard<LiveStatus>(() => tauriInvoke('client_status'))

export const setConsumeEnabled = (selection: ConsumeSelection[]) =>
  guard<void>(() => tauriInvoke('set_consume_enabled', { selection }))

export const setStaticServices = (selection: StaticSelection[]) =>
  guard<void>(() => tauriInvoke('set_static_services', { selection }))

export const setAutostart = (enabled: boolean) =>
  guard<boolean>(() => tauriInvoke('set_autostart', { enabled }))

export const isAutostartEnabled = () => guard<boolean>(() => tauriInvoke('is_autostart_enabled'))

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
