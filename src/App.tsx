/**
 * Top-level shell.
 *
 * Renders the client-shell immediately in signed-out mode; restores the
 * optional meshly.link session in the background. A slow or unreachable
 * account service must never block local NodeID workflows.
 *
 * Auth handoff: subscribe to `meshly-client://auth/callback` deep links
 * (delivered by the Tauri shell after the user completes Google OAuth in
 * the system browser), exchange the token, and refresh the session.
 */
import { useEffect, useRef, useState } from 'react'
import { ClientShell } from '@/features/app/ClientShell'
import { getSession, signOut, type Session } from '@/features/auth/authClient'
import { exchangeHandoffToken, onAuthHandoffDeepLink } from '@/features/auth/loginHandoff'
import type { UnlistenFn } from '@tauri-apps/api/event'

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const sessionRestore = useRef<AbortController | null>(null)
  const deepLinkUnlisten = useRef<UnlistenFn | null>(null)

  // Background restore of the existing session cookie.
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

  // Deep-link handoff: the user finishes Google OAuth in the system browser,
  // meshly.link 302s to meshly-client://auth/callback?token=…, the OS hands
  // it to us, we exchange the token for a session cookie and refresh state.
  useEffect(() => {
    void onAuthHandoffDeepLink(async (token) => {
      await exchangeHandoffToken(token)
      const restored = await getSession()
      setSession(restored)
    }).then((unlisten) => {
      deepLinkUnlisten.current = unlisten
    })
    return () => {
      const u = deepLinkUnlisten.current
      if (u) void u()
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