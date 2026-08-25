import * as React from 'react'
import { dictionaries, resolveLocale, type Locale } from './locale'
import type { Dict } from './dictionaries/en'

type TFn = (key: string, params?: Record<string, string | number>) => string

interface I18nValue {
  locale: Locale
  t: TFn
}

const I18nContext = React.createContext<I18nValue | null>(null)

/** Translate via dot-path with `{var}` interpolation. */
function translate(dict: Dict, key: string, params?: Record<string, string | number>): string {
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

export function I18nProvider({ children }: { children: React.ReactNode }) {
  // Single read of localStorage at mount. The locale is rarely switched
  // (no in-app switcher today); if one is added, lift this to state and
  // re-broadcast via a custom event.
  const value = React.useMemo<I18nValue>(() => {
    const locale = resolveLocale()
    const dict = dictionaries[locale]
    const t: TFn = (key, params) => translate(dict, key, params)
    return { locale, t }
  }, [])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useTranslation(): I18nValue {
  const ctx = React.useContext(I18nContext)
  if (!ctx) throw new Error('useTranslation must be used inside <I18nProvider>')
  return ctx
}