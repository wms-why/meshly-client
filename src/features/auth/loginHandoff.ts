/**
 * Browser-based sign-in for the desktop client.
 *
 * Flow:
 *   1. User clicks "Sign in" in the sidebar.
 *   2. `openBrowserLogin()` calls `@tauri-apps/plugin-shell.open()` to launch
 *      the OS default browser at `meshly.link/login?client=meshly-client`.
 *   3. The web app does whatever login (Google OAuth, GitHub, email/password)
 *      and ends with a 302 to `meshly-client://auth/callback?token=...`.
 *   4. The OS dispatches the deep link to the running Tauri app (single
 *      instance), the Rust side re-emits it as a window event via the
 *      deep-link plugin, and our `onDeepLink` listener calls
 *      `exchangeHandoffToken(token)`.
 *   5. `exchangeHandoffToken` POSTs the token to
 *      `meshly.link/api/auth/handoff/exchange`. Better-auth consumes the
 *      one-shot row in D1 and sets the session cookie on this origin. The
 *      WebView now has a valid session — `getSession()` returns it.
 *
 *   No login UI lives in this app. If you need it, edit meshly-web, not here.
 */
import { open as openShell } from '@tauri-apps/plugin-shell'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { api, ApiError } from '@/lib/api'
import { MESHLY_WEB_URL } from '@/lib/env'

const DEEP_LINK_EVENT = 'meshly-client://auth/callback'
const HANDOFF_TOKEN_PARAM = 'token'

/**
 * Open the OS default browser to meshly.link's login page, configured so the
 * post-OAuth callback routes through the handoff endpoint and ends in a
 * `meshly-client://` deep link. Returns the opened URL for diagnostics.
 */
export async function openBrowserLogin(): Promise<string> {
  const url = `${MESHLY_WEB_URL}/login?client=meshly-client`
  // open() returns the URL on platforms that don't actually spawn a process.
  await openShell(url)
  return url
}

/**
 * Extract the handoff token from a `meshly-client://auth/callback?token=…`
 * URL. Returns null if the URL doesn't match the expected shape.
 */
export function parseHandoffToken(rawUrl: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }
  if (parsed.protocol !== 'meshly-client:') return null
  if (parsed.host !== 'auth' || parsed.pathname !== '/callback') return null
  return parsed.searchParams.get(HANDOFF_TOKEN_PARAM)
}

/**
 * Subscribe to deep-link deliveries for the lifetime of `App`. Returns the
 * unlisten function. The callback receives the parsed handoff token and may
 * throw — the wrapper logs and swallows.
 */
export function onAuthHandoffDeepLink(
  handler: (token: string, rawUrl: string) => void | Promise<void>,
): Promise<UnlistenFn> {
  return listen<string>(DEEP_LINK_EVENT, (event) => {
    const raw = event.payload
    const token = parseHandoffToken(raw)
    if (!token) {
      console.warn('ignored non-handoff deep link', raw)
      return
    }
    void Promise.resolve(handler(token, raw)).catch((err: unknown) => {
      console.error('auth handoff handler failed', err)
    })
  })
}

/**
 * Exchange a one-shot handoff token for the session cookie. On success the
 * WebView now has a valid better-auth session and `getSession()` returns it.
 */
export async function exchangeHandoffToken(token: string): Promise<void> {
  try {
    await api<{ ok: true }>('/api/auth/handoff/exchange', {
      method: 'POST',
      body: { token },
    })
  } catch (e) {
    if (e instanceof ApiError) {
      throw new Error(`handoff exchange failed (HTTP ${e.status}): ${e.reason}`)
    }
    throw e
  }
}