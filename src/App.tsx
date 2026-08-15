/**
 * Top-level shell. Decides whether to show the login screen or the
 * authenticated dashboard. v1 uses a plain state machine — TanStack Router
 * is the planned next step.
 */
import { useEffect, useState } from 'react'
import { Login } from '@/features/auth/Login'
import { Dashboard } from '@/features/app/Dashboard'
import { getSession, type Session } from '@/features/auth/authClient'

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    void getSession().then(setSession)
  }, [])

  if (session === undefined) {
    return <CenterLoading />
  }
  if (session === null) {
    return (
      <Login
        onSignedIn={(s) => {
          setSession(s)
        }}
      />
    )
  }
  return (
    <Dashboard
      session={session}
      onSignOut={async () => {
        await signOutLocal()
        setSession(null)
      }}
    />
  )
}

async function signOutLocal() {
  const { signOut } = await import('@/features/auth/authClient')
  await signOut()
}

function CenterLoading() {
  return (
    <div className="flex h-screen items-center justify-center">
      <span className="text-fg-3 text-sm font-mono">loading…</span>
    </div>
  )
}
