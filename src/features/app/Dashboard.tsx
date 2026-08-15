import { useEffect, useState } from 'react'
import type { Session } from '@/features/auth/authClient'
import { DevicesView } from '@/features/devices/DevicesView'
import { ServicesView } from '@/features/services/ServicesView'
import { SettingsView } from '@/features/settings/SettingsView'
import { ensureIdentity, type IdentityInfo } from '@/features/client/tauri'

type Tab = 'overview' | 'devices' | 'services' | 'settings'

export function Dashboard({
  session,
  onSignOut,
}: {
  session: Session
  onSignOut: () => void | Promise<void>
}) {
  const [tab, setTab] = useState<Tab>('overview')
  const [identity, setIdentity] = useState<IdentityInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    void ensureIdentity()
      .then(setIdentity)
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
  }, [])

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
        <NavItem active={tab === 'devices'} onClick={() => setTab('devices')}>
          Devices
        </NavItem>
        <NavItem active={tab === 'services'} onClick={() => setTab('services')}>
          Services
        </NavItem>

        <div className="grp">Settings</div>
        <NavItem active={tab === 'settings'} onClick={() => setTab('settings')}>
          Preferences
        </NavItem>

        <div className="mt-auto pt-6">
          <div className="text-xs text-fg-3 truncate" title={session.user.email}>
            {session.user.email}
          </div>
          <button
            onClick={() => void onSignOut()}
            className="text-xs text-fg-2 hover:text-foreground mt-2"
          >
            Sign out
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-auto app-main">
        <div className="app-topbar">
          <span className="app-crumb">
            meshly / <b>{tab}</b>
          </span>
        </div>
        {err && (
          <div className="field-hint err mb-4">{err}</div>
        )}
        {tab === 'overview' && (
          <Overview identity={identity} />
        )}
        {tab === 'devices' && (
          <DevicesView prefillNodeId={identity?.nodeId} />
        )}
        {tab === 'services' && <ServicesView />}
        {tab === 'settings' && <SettingsView />}
      </main>
    </div>
  )
}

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

function Overview({ identity }: { identity: IdentityInfo | null }) {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="page-h">Welcome</h1>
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
        Manage your devices, see what you can consume, and start the sidecar
        from the tabs on the left.
      </p>
    </div>
  )
}
