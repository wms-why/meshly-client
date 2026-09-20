import { useEffect, useState } from 'react'
import { Button, Card, CardBody, CardHeader } from '@/components/ui'
import { isAutostartEnabled, setAutostart } from '@/features/client/tauri'
import { useTheme, type Theme } from '@/features/theme'
import { useTranslation } from '@/features/i18n/provider'
import { MESHLY_WEB_URL } from '@/lib/env'

export function SettingsView() {
  const [autostart, setAutostartState] = useState<boolean | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    void isAutostartEnabled()
      .then(setAutostartState)
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
  }, [])

  async function toggleAutostart() {
    setErr(null)
    try {
      const next = !(autostart ?? false)
      const actual = await setAutostart(next)
      setAutostartState(actual)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <ThemeCard />

      <Card>
        <CardHeader>Worker URL</CardHeader>
        <CardBody>
          <div className="flex items-center gap-3">
            <code className="font-mono text-xs">{MESHLY_WEB_URL}</code>
            <span className="text-fg-3 text-xs">
              (compile-time default — change VITE_MESHLY_WEB_URL and rebuild)
            </span>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>Launch on login</CardHeader>
        <CardBody>
          <div className="flex items-center gap-3">
            <span className="text-sm">
              {autostart === null ? '…' : autostart ? 'Enabled' : 'Disabled'}
            </span>
            <Button variant="outline" onClick={() => void toggleAutostart()}>
              {autostart ? 'Disable' : 'Enable'}
            </Button>
          </div>
          {err && <div className="field-hint err mt-3">{err}</div>}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>About</CardHeader>
        <CardBody>
          <div className="text-sm text-fg-2">
            meshly-client v0.1.0. Manages the <code>meshly-core-client</code>{' '}
            sidecar that talks to <code>meshly.link</code>.
          </div>
        </CardBody>
      </Card>
    </div>
  )
}

/**
 * Three-mode theme picker. Renders one button per option; the active
 * mode uses `btn-primary` (the brand-ember fill), the other two use
 * `btn-outline` so the choice is visible without colour being the only
 * cue. The hint below surfaces the system-tracking behaviour in case
 * the user is wondering why changing macOS appearance flips the app.
 */
function ThemeCard() {
  const { theme, setTheme } = useTheme()
  const { t } = useTranslation()
  const options: Theme[] = ['light', 'dark', 'system']

  return (
    <Card>
      <CardHeader>{t('theme.cardTitle')}</CardHeader>
      <CardBody>
        <div role="radiogroup" aria-label={t('theme.cardTitle')} className="flex flex-wrap gap-2">
          {options.map((opt) => (
            <button
              key={opt}
              type="button"
              role="radio"
              aria-checked={theme === opt}
              onClick={() => setTheme(opt)}
              className={`btn ${theme === opt ? 'btn-primary' : 'btn-outline'}`}
            >
              {t(`theme.option.${opt}`)}
            </button>
          ))}
        </div>
        <div className="field-hint mt-3">{t('theme.hint')}</div>
      </CardBody>
    </Card>
  )
}