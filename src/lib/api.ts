import { apiUrl } from './env'

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly reason: string,
    message: string,
  ) {
    super(message)
  }
}

export interface ApiOptions extends Omit<RequestInit, 'body'> {
  body?: unknown
  /** Query params appended to the path. */
  query?: Record<string, string | number | undefined>
}

function buildUrl(path: string, query?: Record<string, string | number | undefined>): string {
  const base = apiUrl(path)
  if (!query) return base
  const qs = Object.entries(query)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&')
  return qs ? `${base}?${qs}` : base
}

/**
 * Fetch wrapper that:
 * - prepends the configured meshly-web origin,
 * - sends cookies (better-auth session) via `credentials: 'include'`,
 * - serializes `body` to JSON when it's an object,
 * - throws `ApiError` on non-2xx, parsing the body for a `{ reason }` field if present.
 */
export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const { body, query, headers, ...rest } = opts
  const init: RequestInit = {
    ...rest,
    credentials: 'include',
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(headers ?? {}),
    },
  }
  if (body !== undefined) init.body = JSON.stringify(body)

  const url = buildUrl(path, query)
  const res = await fetch(url, init)

  // 401 / 403 — let the caller decide (redirect to /login, show banner, etc.)
  if (!res.ok) {
    let reason = ''
    try {
      const text = await res.text()
      const parsed = JSON.parse(text) as { reason?: string }
      reason = parsed.reason ?? text
    } catch {
      reason = await res.text().catch(() => '')
    }
    throw new ApiError(res.status, reason, `HTTP ${res.status} ${res.statusText} on ${path}`)
  }

  // Empty body → undefined
  const text = await res.text()
  if (!text) return undefined as T
  return JSON.parse(text) as T
}
