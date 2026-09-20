/**
 * Theme state — three-mode toggle (light / dark / system).
 *
 * meshly-client is a Tauri shell with no SSR, so we don't need cookies
 * (meshly-web's pattern). localStorage is the single source of truth;
 * the anti-FOUC boot script in `index.html` reads from the same key
 * before stylesheets paint, so the first frame already matches the
 * persisted choice or the OS preference.
 *
 * `system` means "follow `prefers-color-scheme`" — when the user hasn't
 * picked an explicit value, this is what `resolveStoredTheme` returns
 * and what `useTheme` writes back into `.dark` on `<html>`.
 */

export type Theme = 'light' | 'dark' | 'system'

/** localStorage key — must match the one inlined in `index.html`. */
export const THEME_STORAGE_KEY = 'meshly.theme'

export function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark' || value === 'system'
}

/**
 * Resolve the stored theme. Falls back to `'system'` when nothing is
 * persisted or localStorage is unavailable (private mode, sandbox).
 */
export function resolveStoredTheme(): Theme {
  if (typeof window === 'undefined') return 'system'
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (isTheme(stored)) return stored
  } catch {
    /* localStorage can throw in privacy modes — ignore */
  }
  return 'system'
}

export function persistTheme(theme: Theme): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    /* ignore */
  }
}

/**
 * Map a stored theme + current OS preference to the resolved
 * `'light' | 'dark'` value the CSS class cares about.
 */
export function resolveAppearance(theme: Theme, prefersDark: boolean): 'light' | 'dark' {
  if (theme === 'system') return prefersDark ? 'dark' : 'light'
  return theme
}