import { useEffect, useState } from 'react'
import { DevicesView } from '@/features/devices/DevicesView'
import { ServicesView } from '@/features/services/ServicesView'
import { SettingsView } from '@/features/settings/SettingsView'
import { ensureIdentity, type IdentityInfo } from '@/features/client/tauri'
import type { Session } from '@/features/auth/authClient'
import { Button } from '@/components/ui'
import { BrandMark } from '@/components/app/BrandMark'
import { SignInNudge } from '@/components/app/SignInNudge'
import { SignInStatusBanner } from '@/components/app/SignInStatusBanner'
import { UserMenu } from '@/components/app/UserMenu'
import { useTranslation } from '@/features/i18n/provider'
import type { SigningPhase } from '@/App'

/**
 * Sign-in itself is exposed as a ghost button in the topbar. While a
 * sign-in is in flight the button disables itself, swaps its label to
 * mirror the phase (Opening browser… / Awaiting sign-in… / Retry), and
 * the `SignInStatusBanner` below the topbar explains what's happening
 * to anyone who didn't see the original click.
 *
 * The flow: click → App invokes `start_login_handoff` (binds a
 * one-shot loopback HTTP server) → opens the system browser at
 * meshly.link/login?client=meshly-client&callback_port=<port> → user
 * finishes Google / email login there → browser 302s to
 * `http://127.0.0.1:<port>/auth/callback?token=…` → the Tauri HTTP
 * handler emits `auth-handoff-token` → App exchanges the token and
 * updates session. We never gate the rest of the UI on the session;
 * the app ships no in-app login form (see AGENTS.md).
 */
export function ClientShell({
  session,
  signingPhase,
  signInError,
  onStartSignIn,
  onDismissSignInError,
  onSignOut,
}: {
  session: Session | null
  signingPhase: SigningPhase
  signInError: string | null
  onStartSignIn: () => void
  onDismissSignInError: () => void
  onSignOut: () => void | Promise<void>
}) {
  const [tab, setTab] = useState<Tab>('overview')
  const [identity, setIdentity] = useState<IdentityInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const { t } = useTranslation()

  useEffect(() => {
    void ensureIdentity()
      .then(setIdentity)
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
  }, [])

  const signedIn = session !== null
  const inFlight = signingPhase === 'opening' || signingPhase === 'awaiting'
  const { topbarLabel } = (() => {
    if (signedIn) return { topbarLabel: null }
    if (signingPhase === 'opening') return { topbarLabel: t('signIn.topbar.openingBrowser') }
    if (signingPhase === 'awaiting') return { topbarLabel: t('signIn.topbar.awaiting') }
    if (signingPhase === 'error') return { topbarLabel: t('signIn.topbar.retry') }
    return { topbarLabel: t('signIn.topbar.signIn') }
  })()

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="app-side w-[220px] flex-none">
        <div className="brand">
          <BrandMark height={26} />
        </div>

        <div className="grp">Workspace</div>
        <NavItem active={tab === 'overview'} onClick={() => setTab('overview')}>
          {t('app.tabs.overview')}
        </NavItem>
        <NavItem active={tab === 'services'} onClick={() => setTab('services')}>
          {t('app.tabs.services')}
        </NavItem>
        {signedIn && (
          <NavItem active={tab === 'devices'} onClick={() => setTab('devices')}>
            {t('app.tabs.devices')}
          </NavItem>
        )}

        <div className="grp">Settings</div>
        <NavItem active={tab === 'settings'} onClick={() => setTab('settings')}>
          {t('app.tabs.preferences')}
        </NavItem>

      </aside>

      <main className="flex-1 overflow-auto app-main">
        <div className="app-topbar">
          <span className="app-crumb">
            meshly / <b>{tab}</b>
          </span>
          <div className="flex-1" />
          {signedIn ? (
            <UserMenu session={session!} onSignOut={onSignOut} />
          ) : (
            <Button
              variant="ghost"
              onClick={onStartSignIn}
              disabled={inFlight}
              title={t('signIn.topbar.titleAttr')}
            >
              {topbarLabel}
            </Button>
          )}
        </div>
        {!signedIn && (
          <SignInStatusBanner
            phase={signingPhase}
            error={signInError}
            onCancel={onDismissSignInError}
            onDismissError={onDismissSignInError}
          />
        )}
        {err && <div className="field-hint err mb-4">{err}</div>}
        {tab === 'overview' && (
          <Overview
            identity={identity}
            signedIn={signedIn}
            onStartSignIn={onStartSignIn}
            inFlight={inFlight}
          />
        )}
        {tab === 'services' && <ServicesView session={session} />}
        {tab === 'devices' && signedIn && <DevicesView prefillNodeId={identity?.nodeId} />}
        {tab === 'settings' && <SettingsView />}
      </main>
    </div>
  )
}

type Tab = 'overview' | 'devices' | 'services' | 'settings'

function NavItem({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <div
      className={`app-nav-item ${active ? 'active' : ''}`}
      onClick={onClick}
    >
      {children}
    </div>
  )
}

function Overview({
  identity,
  signedIn,
  onStartSignIn,
  inFlight,
}: {
  identity: IdentityInfo | null
  signedIn: boolean
  onStartSignIn: () => void
  inFlight: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-6">
      <h1 className="page-h">{t('app.welcome')}</h1>
      {!signedIn && (
        <div className="field-hint">
          {t('app.signedOutHint', {
            services: t('app.tabs.services'),
            signin: t('signIn.topbar.signIn'),
            web: 'meshly.link',
          })}
        </div>
      )}
      <div className="card">
        <div className="card-h">{t('app.identityCardTitle')}</div>
        <div className="card-b flex flex-col gap-2">
          <div className="text-fg-3 text-xs">{t('app.nodeIdLabel')}</div>
          <code className="font-mono text-sm break-all">
            {identity?.nodeId ?? 'loading…'}
          </code>
          <div className="text-fg-3 text-xs mt-2">{t('app.identityPathLabel')}</div>
          <code className="font-mono text-xs break-all">
            {identity?.identityPath ?? '—'}
          </code>
        </div>
      </div>
      <p className="text-fg-3 text-sm">{t('app.overviewFooter')}</p>
      {!signedIn && (
        <SignInNudge onStartSignIn={onStartSignIn} disabled={inFlight} />
      )}
    </div>
  )
}
