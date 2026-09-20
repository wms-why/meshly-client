/**
 * Top-level shell.
 *
 * Renders the client-shell immediately in signed-out mode; restores the
 * optional meshly.link session in the background. A slow or unreachable
 * account service must never block local NodeID workflows.
 *
 * Auth handoff: subscribe to `auth-handoff-token` events emitted by the
 * Tauri-side loopback HTTP server (see login_handoff.rs) after the user
 * completes Google OAuth in the system browser. Exchange the token and
 * refresh the session.
 *
 * `signingPhase` is the lifecycle of one in-flight browser sign-in:
 *
 *   idle      — nothing happening
 *   opening   — `invoke('start_login_handoff')` is in flight, or
 *               `openShell` hasn't returned yet. Very short-lived.
 *   awaiting  — browser is open, we're waiting for the loopback
 *               callback. Auto-times out after `SIGN_IN_TIMEOUT_MS`.
 *   error     — invoke failed or timeout fired. Banner shows the
 *               reason and a Retry button; clears on next start.
 *
 * The phase lives here (not in ClientShell) so the handoff listener
 * — which runs in App — can clear it back to `idle` when the token
 * arrives, regardless of which sub-tab is currently mounted.
 */
import { useEffect, useRef, useState } from 'react'
import { ClientShell } from '@/features/app/ClientShell'
import { getSession, signOut, type Session } from '@/features/auth/authClient'
import { exchangeHandoffToken, onAuthHandoffToken, openBrowserLogin } from '@/features/auth/loginHandoff'
import { useTranslation } from '@/features/i18n/provider'
import type { UnlistenFn } from '@tauri-apps/api/event'

export type SigningPhase = 'idle' | 'opening' | 'awaiting' | 'error'

const SIGN_IN_TIMEOUT_MS = 90_000

export function App() {
  const { t } = useTranslation()
  const [session, setSession] = useState<Session | null>(null)
  const [signingPhase, setSigningPhase] = useState<SigningPhase>('idle')
  const [signInError, setSignInError] = useState<string | null>(null)
  const sessionRestore = useRef<AbortController | null>(null)
  const handoffUnlisten = useRef<UnlistenFn | null>(null)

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

  // Loopback HTTP handoff: the user finishes Google OAuth in the system
  // browser, meshly.link 302s the browser to 127.0.0.1:<port>/auth/callback
  // ?token=… where <port> is the OS-assigned port of our one-shot HTTP
  // server. That server emits `auth-handoff-token` with the token; we
  // exchange it for a session cookie and refresh state.
  useEffect(() => {
    void onAuthHandoffToken(async (token) => {
      try {
        await exchangeHandoffToken(token)
        // Cancel the still-in-flight session restore so its result
        // can't overwrite the freshly exchanged session (race).
        cancelSessionRestore()
        const restored = await getSession()
        setSession(restored)
        setSigningPhase('idle')
        setSignInError(null)
      } catch (error: unknown) {
        console.error('sign-in handoff exchange failed', error)
        setSignInError(t('signInError.exchange'))
        setSigningPhase('error')
      }
    }).then((unlisten) => {
      handoffUnlisten.current = unlisten
    })
    return () => {
      const u = handoffUnlisten.current
      if (u) void u()
    }
  }, [t])

  const cancelSessionRestore = () => {
    sessionRestore.current?.abort()
    sessionRestore.current = null
  }

  // Once the browser is open and we're waiting for the loopback callback,
  // give the user a finite window — if they never come back, surface an
  // error rather than leaving the spinner up forever.
  useEffect(() => {
    if (signingPhase !== 'awaiting') return
    const id = window.setTimeout(() => {
      setSignInError(t('signInError.timeout'))
      setSigningPhase('error')
    }, SIGN_IN_TIMEOUT_MS)
    return () => window.clearTimeout(id)
  }, [signingPhase, t])

  async function startSignIn() {
    setSignInError(null)
    setSigningPhase('opening')
    try {
      await openBrowserLogin()
      // Browser is open; the loopback-HTTP server is bound. From here
      // we wait for the handoff token (which the listener above will
      // convert into a phase=idle transition).
      setSigningPhase('awaiting')
    } catch (error: unknown) {
      console.error('sign-in handoff failed to start', error)
      setSignInError(
        error instanceof Error ? error.message : t('signInError.browser'),
      )
      setSigningPhase('error')
    }
  }

  function dismissSignInError() {
    setSignInError(null)
    setSigningPhase('idle')
  }

  return (
    <ClientShell
      session={session}
      signingPhase={signingPhase}
      signInError={signInError}
      onStartSignIn={() => void startSignIn()}
      onDismissSignInError={dismissSignInError}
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
