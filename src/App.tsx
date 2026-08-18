/**
 * Top-level shell. Resolves the session (loading / null / Session)
 * and hands control to <ClientShell>. We never gate ClientShell on
 * `session === null` — login is an optional convenience for the
 * user-layer (Devices / cloud services), not a precondition for the
 * client-shell.
 *
 * v1 uses a plain state machine — TanStack Router is the planned
 * next step.
 */
import { useEffect, useState } from 'react'
import { ClientShell } from '@/features/app/ClientShell'
import { getSession, signOut, type Session } from '@/features/auth/authClient'

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    void getSession().then(setSession)
  }, [])

  if (session === undefined) {
    return <CenterLoading />
  }

  return (
    <ClientShell
      session={session}
      onSignIn={(s) => {
        setSession(s)
      }}
      onSignOut={async () => {
        try {
          await signOut()
        } catch {
          /* even if the server call fails, drop local state — the
             cookie is the only thing that matters server-side. */
        }
        setSession(null)
      }}
    />
  )
}

function CenterLoading() {
  return (
    <div className="flex h-screen items-center justify-center">
      <span className="text-fg-3 text-sm font-mono">loading…</span>
    </div>
  )
}