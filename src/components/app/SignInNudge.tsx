/**
 * Opt-in sign-in nudge.
 *
 * Appears at the bottom of the Overview tab when session === null AND the
 * user hasn't dismissed it. Dismissal is persisted via zustand `persist`
 * (matching the pattern in features/services/directConnectionsStore.ts)
 * so it survives reloads and is testable in node-pool Vitest.
 *
 * Clicking either CTA triggers `openShell()` directly — we deliberately
 * do NOT show any "Opening browser…" / "Handoff in progress" / "Failed"
 * UI inside the app. AGENTS.md: "the invariant is that the app ships no
 * login UI." The system browser window is the user's feedback channel.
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

async function openLoginInBrowser(): Promise<void> {
  await openShell(`${MESHLY_WEB_URL}/login?client=meshly-client`)
}

async function openDocsInBrowser(): Promise<void> {
  await openShell(`${MESHLY_WEB_URL}/docs/desktop-sign-in`)
}

export function SignInNudge() {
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
        <Button onClick={() => void openLoginInBrowser()}>{t('signIn.nudge.cta')}</Button>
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