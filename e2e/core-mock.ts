/**
 * Browser shim for `@tauri-apps/api/core` used only by Playwright
 * specs (vite is run with E2E=1 so this file is aliased in place of
 * the real plugin — see vite.config.ts).
 *
 * The real `invoke` requires `window.__TAURI_INTERNALS__`, which only
 * exists in the Tauri WebView. In a plain Chromium tab it would throw
 * the moment `openBrowserLogin()` calls `invoke('start_login_handoff')`,
 * which would prevent the click-through flow from ever reaching
 * `open(url)`. The e2e shell-mock records the URL it would have opened;
 * this shim just needs to return a fixed port so the URL has the
 * `&callback_port=N` suffix and the rest of the assertions match.
 *
 * `start_login_handoff` returns the OS-assigned port of a real TCP
 * listener in production; here we just hand back a fixed number so
 * the URL is deterministic and `expect(...).toContain('/login?client=
 * meshly-client')` continues to hold.
 */

const FAKE_LOOPBACK_PORT = 51234

export async function invoke<T>(cmd: string): Promise<T> {
  if (cmd === 'start_login_handoff') {
    return FAKE_LOOPBACK_PORT as T
  }
  throw new Error(`e2e core-mock: unhandled invoke(${cmd}) — please add a fake here if a new spec needs it`)
}

// Re-export the rest of the surface as no-ops so callers don't trip on
// missing symbols. Specs that need richer behaviour can extend this file.
export const isTauri = false
export async function transformCallback(): Promise<number> {
  return 0
}
export class Channel<T> {
  // no-op stub
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  constructor(_handler?: (msg: T) => void) {}
}
// @ts-expect-error — partial stub, only present to satisfy import resolution
export const addPluginListener = async () => () => {}
// @ts-expect-error — partial stub
export const checkPermissions = async () => ({}) as never
// @ts-expect-error — partial stub
export const requestPermissions = async () => ({}) as never
export const convertFileSrc = (path: string) => path
// @ts-expect-error — partial stub
export const PermissionState = {} as never