import { en, type Dict } from './dictionaries/en'
import { zh } from './dictionaries/zh'

export const locales = ['en', 'zh'] as const
export type Locale = (typeof locales)[number]
export const defaultLocale: Locale = 'en'

export const dictionaries: Record<Locale, Dict> = { en, zh }

/** localStorage key for the persisted locale choice. */
export const LOCALE_STORAGE_KEY = 'meshly.locale'

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value)
}

type Params = Record<string, string | number>

/**
 * Dot-path lookup with `{var}` interpolation. Missing key returns the
 * key itself (so unfinished translations surface as "auth.loginTitle"
 * instead of silently falling back to English).
 */
export function translate(dict: Dict, key: string, params?: Params): string {
  const value = key.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object' && part in acc) return (acc as Record<string, unknown>)[part]
    return undefined
  }, dict)
  if (typeof value !== 'string') return key
  if (!params) return value
  return value.replace(/\{(\w+)\}/g, (_, name: string) =>
    name in params ? String(params[name]) : `{${name}}`,
  )
}

/**
 * Resolve the active locale from localStorage; fall back to the default.
 * Centralised here so server-side renders (none today) and client renders
 * agree on the same source.
 */
export function resolveLocale(): Locale {
  if (typeof window === 'undefined') return defaultLocale
  try {
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY)
    if (isLocale(stored)) return stored
  } catch {
    /* localStorage can throw in privacy modes — ignore */
  }
  return defaultLocale
}

export function persistLocale(locale: Locale): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  } catch {
    /* ignore */
  }
}