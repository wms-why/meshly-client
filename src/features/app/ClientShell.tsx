import { useEffect, useState } from 'react'
import { LoginForm } from '@/features/auth/LoginForm'
import { DevicesView } from '@/features/devices/DevicesView'
import { ServicesView } from '@/features/services/ServicesView'
import { SettingsView } from '@/features/settings/SettingsView'
import { ensureIdentity, type IdentityInfo } from '@/features/client/tauri'
import type { Session } from '@/features/auth/authClient'

/**
 * Top-level shell. Always reachable regardless of session — this is
 * the client-shell half of the product split (see AGENTS.md). The
 * user-layer (Devices) appears in the sidebar only when signed in.
 *
 * Sign-in itself is exposed as a footer link in the sidebar; clicking
 * it opens a modal that hosts the existing <LoginForm>. We never gate
 * the rest of the UI on the session.
 */
export function ClientShell({
  session,
  onSignIn,
  onSignOut,
}: {
  session: Session | null
  onSignIn: (s: Session) => void | Promise<void>
  onSignOut: () => void | Promise<void>
}) {
  const [tab, setTab] = useState<Tab>('overview')
  const [identity, setIdentity] = useState<IdentityInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [loginOpen, setLoginOpen] = useState(false)

  useEffect(() => {
    void ensureIdentity()
      .then(setIdentity)
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
  }, [])

  const signedIn = session !== null

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="app-side w-[220px] flex-none">
        <div className="brand">
          <span className="kicker">meshly</span>
        </div>

        <div className="grp">Workspace</div>
        <NavItem active={tab === 'overview'} onClick={() => setTab('overview')}>
          Overview
        </NavItem>
        <NavItem active={tab === 'services'} onClick={() => setTab('services')}>
          Services
        </NavItem>
        {signedIn && (
          <NavItem active={tab === 'devices'} onClick={() => setTab('devices')}>
            Devices
          </NavItem>
        )}

        <div className="grp">Settings</div>
        <NavItem active={tab === 'settings'} onClick={() => setTab('settings')}>
          Preferences
        </NavItem>

        <div className="mt-auto pt-6">
          {signedIn ? (
            <>
              <div className="text-xs text-fg-3 truncate" title={session!.user.email}>
                {session!.user.email}
              </div>
              <button
                onClick={() => void onSignOut()}
                className="text-xs text-fg-2 hover:text-foreground mt-2"
              >
                Sign out
              </button>
            </>
          ) : (
            <button
              type="button"
              className="link-btn text-xs"
              onClick={() => setLoginOpen(true)}
              title="Optional — only needed to discover services shared with you via meshly.link"
            >
              Sign in
            </button>
          )}
        </div>
      </aside>

      <main className="flex-1 overflow-auto app-main">
        <div className="app-topbar">
          <span className="app-crumb">
            meshly / <b>{tab}</b>
          </span>
        </div>
        {err && <div className="field-hint err mb-4">{err}</div>}
        {tab === 'overview' && <Overview identity={identity} signedIn={signedIn} />}
        {tab === 'services' && <ServicesView session={session} />}
        {tab === 'devices' && signedIn && <DevicesView prefillNodeId={identity?.nodeId} />}
        {tab === 'settings' && <SettingsView />}
      </main>

      {loginOpen && (
        <div
          className="modal-backdrop"
          onClick={() => setLoginOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div onClick={(e) => e.stopPropagation()}>
            <LoginForm
              onSignedIn={(s) => {
                void onSignIn(s)
                setLoginOpen(false)
              }}
              onCancel={() => setLoginOpen(false)}
            />
          </div>
        </div>
      )}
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
  return (
    <div className="flex flex-col gap-6">
      <h1 className="page-h">Welcome</h1>
      {!signedIn && (
        <div className="field-hint">
          You can use meshly-client without signing in — paste a NodeID
          on the <b>Services</b> tab to direct-connect. Signing in (link
          in the sidebar) is optional and only unlocks discovering
          services others have shared with you on meshly.link.
        </div>
      )}
      <div className="card">
        <div className="card-h">Your local identity</div>
        <div className="card-b flex flex-col gap-2">
          <div className="text-fg-3 text-xs">NodeID</div>
          <code className="font-mono text-sm break-all">
            {identity?.nodeId ?? 'loading…'}
          </code>
          <div className="text-fg-3 text-xs mt-2">Identity file</div>
          <code className="font-mono text-xs break-all">
            {identity?.identityPath ?? '—'}
          </code>
        </div>
      </div>
      <p className="text-fg-3 text-sm">
        Manage your services, see what you can consume, and start the sidecar
        from the tabs on the left.
      </p>
    </div>
  )
}