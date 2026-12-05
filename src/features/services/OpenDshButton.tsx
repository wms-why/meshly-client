/**
 * "Open DSH" on a service row named `dsh`.
 *
 * Rendered only once the engine reports the consumer as live, because opening
 * the window means loading a page through that listener — before the tunnel is
 * up there is nothing listening, and the failure would be a blank window rather
 * than a useful message.
 *
 * The tunnel's own address is read from `--status`, not from the configured
 * bind: an entry configured with an ephemeral port only learns its real one
 * there.
 */
import { useState } from 'react'
import { Button } from '@/components/ui'
import { useTranslation } from '@/features/i18n/provider'
import { isTauri, openDshSession } from '@/features/client/tauri'

/** Runtime shape of one consumer, as the engine reports it in `--status`. */
export interface ConsumerRuntime {
  state?: 'idle' | 'dialing' | 'live' | 'failed' | null
  local_addr?: string | null
}

/** Service name that means "a dsh host is behind this tunnel". */
const DSH_SERVICE = 'dsh'

interface Props {
  service: string
  sharedSecret: string
  runtime: ConsumerRuntime | undefined
}

export function OpenDshButton({ service, sharedSecret, runtime }: Props) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (service !== DSH_SERVICE || !isTauri()) return null

  const live = runtime?.state === 'live' && !!runtime.local_addr
  if (!live) return null

  const open = async () => {
    setBusy(true)
    setError(null)
    try {
      await openDshSession(runtime!.local_addr!, sharedSecret)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <Button onClick={() => void open()} disabled={busy}>
        {busy ? t('dsh.opening') : t('dsh.open')}
      </Button>
      {error !== null && (
        <span className="text-xs text-destructive" role="alert">
          {t('dsh.openFailed', { reason: error })}
        </span>
      )}
    </span>
  )
}