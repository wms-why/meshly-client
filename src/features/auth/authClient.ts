/**
 * Better-auth session access.
 *
 * v2 dropped the in-app login form entirely — login is a browser-based flow
 * driven by `features/auth/loginHandoff.ts` (system browser → meshly.link →
 * OAuth/email → meshly-client:// deep link → exchange → cookie in WebView).
 * This module owns only the post-login HTTP calls.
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

export async function signOut(): Promise<void> {
  await api<void>('/api/auth/sign-out', { method: 'POST' })
}