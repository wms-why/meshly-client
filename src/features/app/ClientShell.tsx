import { useEffect, useState } from 'react'
import { DevicesView } from '@/features/devices/DevicesView'
import { ServicesView } from '@/features/services/ServicesView'
import { SettingsView } from '@/features/settings/SettingsView'
import { ensureIdentity, type IdentityInfo } from '@/features/client/tauri'
import type { Session } from '@/features/auth/authClient'
import { openBrowserLogin } from '@/features/auth/loginHandoff'
import { Button } from '@/components/ui'
import { SignInNudge } from '@/components/app/SignInNudge'
import { UserMenu } from '@/components/app/UserMenu'
import { useTranslation } from '@/features/i18n/provider'

/**
 * Sign-in itself is exposed as a ghost button in the topbar; clicking
 * it opens the system browser at meshly.link/login?client=meshly-client
 * so the user completes Google / email login there. The deep-link
 * handoff (handled in App.tsx) brings the resulting session back into
 * this WebView. We never gate the rest of the UI on the session, and
 * the app ships no in-app login form (see AGENTS.md).
 */
export function ClientShell({
  session,
  onSignIn: _onSignIn,
  onSignOut,
}: {
  session: Session | null
  onSignIn: (s: Session) => void | Promise<void>
  onSignOut: () => void | Promise<void>
}) {
  const [tab, setTab] = useState<Tab>('overview')
  const [identity, setIdentity] = useState<IdentityInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [signingIn, setSigningIn] = useState(false)
  const { t } = useTranslation()

  useEffect(() => {
    void ensureIdentity()
      .then(setIdentity)
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
  }, [])

  const signedIn = session !== null

  async function startSignIn() {
    setSigningIn(true)
    try {
      await openBrowserLogin()
      // Session refresh happens automatically via the deep-link listener
      // wired up in App.tsx. Nothing more to do here — the modal-style
      // "waiting for browser" UX is intentionally absent; the system
      // browser window itself is the user's feedback channel.
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setSigningIn(false)
    }
  }

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="app-side w-[220px] flex-none">
        <div className="brand">
          <span className="kicker">meshly</span>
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
              onClick={() => void startSignIn()}
              disabled={signingIn}
              title={t('signIn.topbar.titleAttr')}
            >
              {signingIn ? t('signIn.topbar.openingBrowser') : t('signIn.topbar.signIn')}
            </Button>
          )}
        </div>
        {err && <div className="field-hint err mb-4">{err}</div>}
        {tab === 'overview' && <Overview identity={identity} signedIn={signedIn} />}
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
}: {
  identity: IdentityInfo | null
  signedIn: boolean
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
      {!signedIn && <SignInNudge />}
    </div>
  )
}