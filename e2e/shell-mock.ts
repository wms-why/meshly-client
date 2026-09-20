/**
 * Browser shim for `@tauri-apps/plugin-shell` used only by Playwright
 * specs (vite is run with E2E=1 so this file is aliased in place of
 * the real plugin).
 *
 * It records every requested URL on `window.__shellOpenCalls` so specs
 * can assert the loopback-handoff flow was triggered without the OS /
 * Tauri runtime being involved.
 *
 * Window surface kept identical to the real plugin so callers don't
 * notice the swap.
 */
interface ShellOpenCall {
  url: string
  at: number
}

declare global {
  interface Window {
    __shellOpenCalls: ShellOpenCall[]
  }
}

if (typeof window !== 'undefined' && !Array.isArray(window.__shellOpenCalls)) {
  window.__shellOpenCalls = []
}

export async function open(url: string): Promise<void> {
  if (typeof window !== 'undefined') {
    window.__shellOpenCalls.push({ url, at: Date.now() })
  }
}

export default { open }