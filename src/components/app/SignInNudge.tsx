/**
 * Opt-in sign-in nudge.
 *
 * Appears at the bottom of the Overview tab when session === null AND the
 * user hasn't dismissed it. Dismissal is persisted via zustand `persist`
 * (matching the pattern in features/services/directConnectionsStore.ts)
 * so it survives reloads and is testable in node-pool Vitest.
 *
 * The "Sign in" CTA funnels through the same `onStartSignIn` prop the
 * topbar uses, so the loopback HTTP server is bound *before* the
 * browser opens (otherwise meshly.link has no `callback_port` to
 * redirect to and bounces the user back with `handoff_no_callback`).
 * "Learn more" is just a docs link — no handoff needed.
 */
import { X } from 'lucide-react'
import { open as openShell } from '@tauri-apps/plugin-shell'
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { MESHLY_WEB_URL } from '@/lib/env'
import { Button } from '@/components/ui'
import { useTranslation } from '@/features/i18n/provider'

interface NudgeState {
  dismissed: boolean
  dismiss: () => void
}

export const useSignInNudge = create<NudgeState>()(
  persist(
    (set) => ({ dismissed: false, dismiss: () => set({ dismissed: true }) }),
    {
      name: 'meshly.signin-nudge',
      storage: createJSONStorage(() => localStorage),
    },
  ),
)

async function openDocsInBrowser(): Promise<void> {
  await openShell(`${MESHLY_WEB_URL}/docs/desktop-sign-in`)
}

export function SignInNudge({
  onStartSignIn,
  disabled,
}: {
  onStartSignIn: () => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const dismissed = useSignInNudge((s) => s.dismissed)
  const dismiss = useSignInNudge((s) => s.dismiss)
  if (dismissed) return null

  return (
    <aside
      role="note"
      aria-label={t('signIn.nudge.title')}
      className="signin-nudge"
    >
      <div className="signin-nudge-body">
        <strong className="signin-nudge-title">{t('signIn.nudge.title')}</strong>
        <p className="signin-nudge-copy">{t('signIn.nudge.copy')}</p>
      </div>
      <div className="signin-nudge-actions">
        <Button onClick={onStartSignIn} disabled={disabled}>
          {t('signIn.nudge.cta')}
        </Button>
        <button
          type="button"
          className="link-btn text-xs"
          onClick={() => void openDocsInBrowser()}
        >
          {t('signIn.nudge.learnMore')}
        </button>
      </div>
      <button
        type="button"
        aria-label={t('signIn.nudge.dismissLabel')}
        className="signin-nudge-close"
        onClick={dismiss}
      >
        <X size={14} />
      </button>
    </aside>
  )
}