/**
 * `useTheme` — read the stored theme, mutate `<html>` to match, and
 * expose a setter. When the stored theme is `'system'`, also subscribe
 * to `prefers-color-scheme` so OS-level appearance changes propagate
 * without a reload.
 *
 * The class is applied to `document.documentElement` (matching the
 * `@custom-variant dark (&:is(.dark *))` rule in `app.css`) and uses
 * `.classList.toggle('dark', resolved === 'dark')` so a single
 * mutation works for both directions.
 */

import { useCallback, useEffect, useState } from 'react'
import {
  persistTheme,
  resolveAppearance,
  resolveStoredTheme,
  type Theme,
} from './theme'

interface UseThemeResult {
  theme: Theme
  setTheme: (next: Theme) => void
}

export function useTheme(): UseThemeResult {
  const [theme, setThemeState] = useState<Theme>(() => resolveStoredTheme())

  // Sync to <html> and, when in `system` mode, follow the OS.
  useEffect(() => {
    const root = document.documentElement

    const apply = (resolved: 'light' | 'dark') => {
      root.classList.toggle('dark', resolved === 'dark')
    }

    if (theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)')
      apply(resolveAppearance('system', mq.matches))
      const handler = (event: MediaQueryListEvent) => {
        apply(resolveAppearance('system', event.matches))
      }
      mq.addEventListener('change', handler)
      return () => mq.removeEventListener('change', handler)
    }

    apply(resolveAppearance(theme, false))
    return undefined
  }, [theme])

  const setTheme = useCallback((next: Theme) => {
    persistTheme(next)
    setThemeState(next)
  }, [])

  return { theme, setTheme }
}