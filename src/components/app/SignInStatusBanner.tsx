/**
 * Visible feedback for an in-flight browser sign-in.
 *
 * The sign-in itself happens in the system browser window — invisible to
 * someone staring at the desktop app. Without this banner the user can't
 * tell whether meshly-client has actually started the flow, is still
 * waiting, or has failed. So we surface three states:
 *
 *   awaiting  — browser is open, we're listening for the loopback
 *               callback. Spinner + cancel.
 *   error     — start failed, or we timed out waiting. Reason +
 *               dismiss.
 *
 * `idle` and `opening` render nothing (opening is sub-second and the
 * topbar button itself shows "Opening browser…").
 */
import { Loader2, XCircle } from 'lucide-react'
import { useTranslation } from '@/features/i18n/provider'
import type { SigningPhase } from '@/App'

export function SignInStatusBanner({
  phase,
  error,
  onCancel,
  onDismissError,
}: {
  phase: SigningPhase
  error: string | null
  onCancel: () => void
  onDismissError: () => void
}) {
  const { t } = useTranslation()

  if (phase === 'awaiting') {
    return (
      <aside role="status" aria-live="polite" className="signin-status awaiting">
        <Loader2 size={16} className="signin-status-icon animate-spin" aria-hidden="true" />
        <span className="signin-status-msg">{t('signIn.banner.awaiting')}</span>
        <button
          type="button"
          className="signin-status-action"
          onClick={onCancel}
          title={t('signIn.banner.cancelTitle')}
        >
          {t('signIn.banner.cancel')}
        </button>
      </aside>
    )
  }

  if (phase === 'error' && error) {
    return (
      <aside role="alert" aria-live="assertive" className="signin-status error">
        <XCircle size={16} className="signin-status-icon" aria-hidden="true" />
        <span className="signin-status-msg">{error}</span>
        <button
          type="button"
          className="signin-status-action"
          onClick={onDismissError}
          title={t('signIn.banner.cancelTitle')}
        >
          {t('signIn.banner.cancel')}
        </button>
      </aside>
    )
  }

  return null
}
