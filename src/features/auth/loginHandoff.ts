/**
 * Browser-based sign-in for the desktop client.
 *
 * Flow:
 *   1. User clicks "Sign in" in the sidebar.
 *   2. `openBrowserLogin()` calls the Rust `start_login_handoff` command,
 *      which binds a one-shot HTTP server on 127.0.0.1:<random_port>.
 *   3. We open the system browser to
 *      `meshly.link/login?client=meshly-client&callback_port=<port>`.
 *   4. The user completes Google OAuth / email-password login on
 *      meshly.link; the web flow 302's the browser to
 *      `http://127.0.0.1:<port>/auth/callback?token=…`.
 *   5. The Tauri-side HTTP server reads the token, emits the
 *      `auth-handoff-token` window event, and shuts down.
 *   6. Our `onAuthHandoffToken` listener calls `exchangeHandoffToken(token)`.
 *   7. `exchangeHandoffToken` POSTs the token to
 *      `meshly.link/api/auth/handoff/exchange`. Better-auth consumes the
 *      one-shot row in D1 and sets the session cookie on this origin.
 *      The WebView now has a valid session — `getSession()` returns it.
 *
 *   No login UI lives in this app. If you need it, edit meshly-web, not here.
 *
 * Why loopback HTTP and not `meshly-client://` deep links: macOS Launch
 * Services only registers custom schemes by reading a `.app` bundle's
 * `CFBundleURLTypes`, so `tauri dev` / bare debug binary can't receive
 * them. Loopback works the same on every desktop OS with no installer step.
 */
import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { open as openShell } from '@tauri-apps/plugin-shell'
import { api, ApiError } from '@/lib/api'
import { MESHLY_WEB_URL } from '@/lib/env'

const AUTH_HANDOFF_EVENT = 'auth-handoff-token'

/**
 * Open the OS default browser to meshly.link's login page, configured so the
 * post-OAuth callback routes through the handoff endpoint and ends in a
 * loopback HTTP callback at the Tauri-side server we just bound.
 *
 * Returns the opened URL for diagnostics.
 */
export async function openBrowserLogin(): Promise<string> {
  // Bind the loopback server FIRST so the port we put in the URL is the
  // one actually listening. The server returns its OS-assigned port via
  // a Tauri command; we just forward that into the login URL.
  const port = await invoke<number>('start_login_handoff')
  const url =
    `${MESHLY_WEB_URL}/login?client=meshly-client` +
    `&callback_port=${encodeURIComponent(String(port))}`
  await openShell(url)
  return url
}

/**
 * Subscribe to `auth-handoff-token` deliveries for the lifetime of `App`.
 * Returns the unlisten function. The callback receives the parsed handoff
 * token and may throw — the wrapper logs and swallows.
 *
 * Multiple subscriptions are fine: each `start_login_handoff` invocation
 * spins up a fresh one-shot server, and only the most recent subscriber
 * matters. `App.tsx` only ever wires one, so this is academic.
 */
export function onAuthHandoffToken(
  handler: (token: string) => void | Promise<void>,
): Promise<UnlistenFn> {
  return listen<string>(AUTH_HANDOFF_EVENT, (event) => {
    const token = event.payload
    if (typeof token !== 'string' || token.length === 0) {
      console.warn('ignored malformed handoff token', token)
      return
    }
    void Promise.resolve(handler(token)).catch((err: unknown) => {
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