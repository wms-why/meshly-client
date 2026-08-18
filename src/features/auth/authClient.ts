/**
 * Better-auth client.
 *
 * v1 uses `fetch` directly against the worker's `/api/auth/*` endpoints
 * rather than the better-auth JS SDK, since the SDK drags in its own
 * storage helpers we don't need inside a Tauri WebView. The cookie that
 * better-auth sets is HttpOnly + SameSite=Lax and the WebView persists
 * it across restarts, so login just means POSTing email+password and
 * letting the response set the cookie.
 */
import { api, ApiError } from '@/lib/api'

export interface Session {
  user: { id: string; email: string; name?: string | null }
  expiresAt?: number
}

export async function getSession(signal?: AbortSignal): Promise<Session | null> {
  try {
    const data = await api<{ user?: Session['user'] } | null>(
      '/api/auth/get-session',
      { signal },
    )
    if (!data?.user) return null
    return { user: data.user }
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null
    throw e
  }
}

export async function signInEmail(email: string, password: string): Promise<Session> {
  // better-auth returns { user, token } on success; on failure throws.
  const data = await api<{ user: Session['user']; token?: string }>(
    '/api/auth/sign-in/email',
    {
      method: 'POST',
      body: { email, password },
    },
  )
  return { user: data.user }
}

export async function signUpEmail(
  email: string,
  password: string,
  name: string,
): Promise<Session> {
  const data = await api<{ user: Session['user'] }>(
    '/api/auth/sign-up/email',
    { method: 'POST', body: { email, password, name } },
  )
  return { user: data.user }
}

export async function signOut(): Promise<void> {
  await api<void>('/api/auth/sign-out', { method: 'POST' })
}
