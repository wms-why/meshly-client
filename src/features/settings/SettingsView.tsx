import { useCallback, useEffect, useState } from 'react'
import { Button, Card, CardBody, CardHeader } from '@/components/ui'
import {
  coreUpdateCheck,
  isAutostartEnabled,
  setAutostart,
  type CoreUpdateCheck,
} from '@/features/client/tauri'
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

      <CoreUpdateCard />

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

/**
 * Whether the bundled `meshly-core-client` is behind the latest release.
 *
 * Strictly a report: the binary lives inside the signed app bundle, so this
 * card can only *say* a newer core exists (`core_update_check` runs
 * `<sidecar> update --check`, which never downloads or writes). A newer core
 * arrives with an app release; `meshly-core-client update` is for a separately
 * installed CLI, which is why the command is shown as text and not as a button
 * that would run it here.
 *
 * `error` from the payload is data, not a rejected promise — offline, a sidecar
 * too old to know `update`, and unreadable output all land in the same place.
 * No session read: this is client-shell, and it works signed out.
 */
function CoreUpdateCard() {
  const { t } = useTranslation()
  const [check, setCheck] = useState<CoreUpdateCheck | null>(null)
  const [busy, setBusy] = useState(true)
  // Set only when the command itself failed (e.g. running outside Tauri);
  // a payload-level `error` is rendered from `check` instead.
  const [failure, setFailure] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setBusy(true)
    setFailure(null)
    try {
      setCheck(await coreUpdateCheck())
    } catch (e) {
      setCheck(null)
      setFailure(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const version = check && !check.error ? `v${check.current}` : null
  const reason = failure ?? check?.error ?? null

  return (
    <Card>
      <CardHeader>{t('coreUpdate.cardTitle')}</CardHeader>
      <CardBody>
        <div className="flex items-center gap-3">
          <span className="text-fg-3 text-xs">{t('coreUpdate.bundledLabel')}</span>
          <code className="font-mono text-sm">
            {version ?? (busy ? t('coreUpdate.checking') : t('coreUpdate.unknown'))}
          </code>
          <div className="flex-1" />
          <Button variant="outline" onClick={() => void refresh()} disabled={busy}>
            {busy ? t('coreUpdate.checking') : t('coreUpdate.checkAgain')}
          </Button>
        </div>

        {reason && (
          <div className="field-hint err mt-3">{t('coreUpdate.failed', { reason })}</div>
        )}

        {!reason && check && !check.available && (
          <div className="field-hint mt-3">{t('coreUpdate.upToDate')}</div>
        )}

        {!reason && check?.available && (
          <div className="mt-3 flex flex-col gap-2">
            <div className="text-sm">
              {t('coreUpdate.available', { tag: `v${check.latest}`, current: `v${check.current}` })}
            </div>
            <code className="font-mono text-xs">meshly-core-client update</code>
            <div className="field-hint">{t('coreUpdate.commandLabel')}</div>
          </div>
        )}

        <div className="field-hint mt-3">{t('coreUpdate.readOnly')}</div>
      </CardBody>
    </Card>
  )
}
