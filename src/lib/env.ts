/// <reference types="vite/client" />
/**
 * Build-time env.
 *
 * `VITE_MESHLY_WEB_URL` is injected by Vite from `import.meta.env`.
 * Default is `https://meshly.link` (the production Worker).
 *
 * Dev vs prod:
 * - `.env.development` (committed) sets the local web dev server URL —
 *   `pnpm dev` / `pnpm tauri dev` automatically picks it up.
 * - For production builds (`pnpm build` / `pnpm tauri build`), no env
 *   file is needed: the FALLBACK below is used.
 * - `.env.local` overrides everything for personal one-offs (gitignored).
 */
const FALLBACK = 'https://meshly.link'

export const MESHLY_WEB_URL: string =
  (import.meta.env.VITE_MESHLY_WEB_URL as string | undefined)?.replace(/\/$/, '') ||
  FALLBACK

export function apiUrl(path: string): string {
  const p = path.startsWith('/') ? path : `/${path}`
  return `${MESHLY_WEB_URL}${p}`
}
