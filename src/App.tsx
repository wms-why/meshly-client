/**
 * Top-level shell. The client-shell renders immediately in signed-out
 * mode, while the optional meshly.link session is restored in the
 * background. A slow or unreachable account service must never block
 * local NodeID workflows.
 *
 * v1 uses a plain state machine — TanStack Router is the planned
 * next step.
 */
import { useEffect, useRef, useState } from 'react'
import { ClientShell } from '@/features/app/ClientShell'
import { getSession, signOut, type Session } from '@/features/auth/authClient'

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const sessionRestore = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    sessionRestore.current = controller
    const timeout = window.setTimeout(() => controller.abort(), 5_000)

    void getSession(controller.signal)
      .then((restoredSession) => {
        if (!controller.signal.aborted) setSession(restoredSession)
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Could not restore meshly.link session', error)
        }
      })
      .finally(() => {
        window.clearTimeout(timeout)
        if (sessionRestore.current === controller) {
          sessionRestore.current = null
        }
      })

    return () => {
      window.clearTimeout(timeout)
      controller.abort()
      if (sessionRestore.current === controller) {
        sessionRestore.current = null
      }
    }
  }, [])

  const cancelSessionRestore = () => {
    sessionRestore.current?.abort()
    sessionRestore.current = null
  }

  return (
    <ClientShell
      session={session}
      onSignIn={(s) => {
        cancelSessionRestore()
        setSession(s)
      }}
      onSignOut={async () => {
        cancelSessionRestore()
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
