/// <reference types="vite/client" />
/**
 * Build-time env.
 *
 * `VITE_MESHLY_WEB_URL` is injected by Vite from `import.meta.env`.
 * Default is `https://meshly.link` (the production Worker).
 * For local dev, set `VITE_MESHLY_WEB_URL=http://127.0.0.1:3000`
 * before running `pnpm dev`.
 */
const FALLBACK = 'https://meshly.link'

export const MESHLY_WEB_URL: string =
  (import.meta.env.VITE_MESHLY_WEB_URL as string | undefined)?.replace(/\/$/, '') ||
  FALLBACK

export function apiUrl(path: string): string {
  const p = path.startsWith('/') ? path : `/${path}`
  return `${MESHLY_WEB_URL}${p}`
}
