/**
 * Scan or paste a pairing payload and add the service it describes.
 *
 * This is the no-account path: no meshly.link sign-in, no grant row. The
 * payload carries the control-plane server, the group token, the service name
 * and the shared secret, which is exactly what `[[consume]]` needs — the engine
 * resolves the provider from the server by service name, so no provider NodeID
 * has to travel in the QR at all.
 *
 * Decoding is delegated to `meshly-core-client pair decode` in Rust. There is
 * deliberately no QR reader in JavaScript here: the engine already owns the
 * codec, and a second implementation is a second set of rules to keep in sync.
 *
 * Input paths, in the order they are offered:
 *   1. the camera, grabbed frame by frame from the running sidecar
 *   2. an image the user picked
 *   3. a payload string they pasted
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Card, CardBody, CardHeader, Input } from '@/components/ui'
import { useTranslation } from '@/features/i18n/provider'
import { decodePairing, decodePairingImage, type PairingInfo } from '@/features/client/tauri'
import { defaultLocalPort } from './defaultLocalPort'
import { makeDirectId, useDirectConnectionsStore } from './directConnectionsStore'
import { saveSecret } from './secretStore'
import { serviceKey } from './store'

/** What the card reports back to the parent view. */
export interface PairingImport {
  /** Toggle key the new row occupies, so the caller can enable it. */
  key: string
  service: string
  label: string | null
  localBind: string
  /** True when the payload named a DSH host we can open a window for. */
  isDsh: boolean
  /** True when this re-paired an existing row rather than creating one. */
  refreshed: boolean
}

interface Props {
  /** Called after a successful import so the caller can push it to the sidecar. */
  onImported: (imported: PairingImport) => void
}

type Phase = 'idle' | 'decoding' | 'error'

export function PairingCard({ onImported }: Props) {
  const { t } = useTranslation()
  const addDirect = useDirectConnectionsStore((s) => s.add)
  const directById = useDirectConnectionsStore((s) => s.byId)
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [pasted, setPasted] = useState('')

  /** Everything the payload becomes, after validation. */
  const apply = useCallback(
    (info: PairingInfo) => {
      // Row identity is derived from the server NodeID and service name, so a
      // second scan of the same pair lands on the same row. That is what makes
      // re-pairing after a secret rotation work — but it also means the bind
      // address could be silently repointed underneath a running tunnel, so an
      // existing row keeps the address the user already chose.
      const id = makeDirectId(info.srv, info.svc)
      const existing = directById[id]
      const localBind = existing?.localBind ?? info.bind ?? defaultLocalPort(info.svc, 'tcp')
      if (!existing) {
        addDirect({
          service: info.svc,
          kind: 'tcp',
          // The payload names the control-plane server, not the provider: the
          // engine looks the provider up by service name, so this field is only
          // the row's identity anchor. It still has to be stable and distinct.
          targetNodeId: info.srv,
          localBind,
          sharedSecret: info.sec,
        })
      }
      // The consume pipeline reads the secret from the secret map, not from the
      // row, so an imported secret has to land there too — this is what
      // actually changes when a provider rotates its secret.
      saveSecret(serviceKey(id, info.svc), info.sec)
      setPasted('')
      setPhase('idle')
      onImported({
        key: serviceKey(id, info.svc),
        service: info.svc,
        label: info.label ?? null,
        localBind,
        isDsh: info.svc === 'dsh',
        refreshed: existing !== undefined,
      })
    },
    [addDirect, directById, onImported],
  )

  const fail = useCallback((e: unknown) => {
    setPhase('error')
    setError(e instanceof Error ? e.message : String(e))
  }, [])

  /** Decode a pasted payload. Failures here are the user's to see. */
  const fromPayload = useCallback(async () => {
    setPhase('decoding')
    setError(null)
    try {
      apply(await decodePairing({ payload: pasted }))
    } catch (e) {
      fail(e)
    }
  }, [apply, fail, pasted])

  /**
   * Decode an image. Returns whether it worked, because the camera needs to
   * know when to stop — and while it is scanning, a failure is just "not that
   * frame yet", not something worth putting on screen seven times a second.
   */
  const fromBytes = useCallback(
    async (bytes: Uint8Array, silent = false): Promise<boolean> => {
      if (!silent) setPhase('decoding')
      if (!silent) setError(null)
      try {
        apply(await decodePairingImage(bytes))
        return true
      } catch (e) {
        if (!silent) fail(e)
        return false
      }
    },
    [apply, fail],
  )

  const fromFile = useCallback(
    async (file: File) => {
      await fromBytes(new Uint8Array(await file.arrayBuffer()))
    },
    [fromBytes],
  )

  return (
    <Card>
      <CardHeader>
        <h2 className="text-base font-medium">{t('pairing.title')}</h2>
        <p className="text-sm text-muted-foreground">{t('pairing.hint')}</p>
      </CardHeader>
      <CardBody className="space-y-3">
        <CameraScan onFrame={(bytes) => fromBytes(bytes, true)} disabled={phase === 'decoding'} />

        <Input
          type="file"
          accept="image/png,image/jpeg"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void fromFile(file)
            e.target.value = ''
          }}
        />

        <div className="flex gap-2">
          <Input
            value={pasted}
            placeholder={t('pairing.pastePlaceholder')}
            onChange={(e) => setPasted(e.target.value)}
          />
          <Button
            onClick={() => void fromPayload()}
            disabled={phase === 'decoding' || pasted.trim() === ''}
          >
            {t('pairing.add')}
          </Button>
        </div>

        {phase === 'decoding' && (
          <p className="text-sm text-muted-foreground">{t('pairing.decoding')}</p>
        )}
        {phase === 'error' && error !== null && (
          <p className="text-sm text-destructive" role="alert">
            {t('pairing.failed', { reason: error })}
          </p>
        )}
      </CardBody>
    </Card>
  )
}

interface CameraProps {
  /** Resolves true once a code was read, so the loop can stop. */
  onFrame: (bytes: Uint8Array) => Promise<boolean>
  disabled: boolean
}

/**
 * Scan cadence.
 *
 * Every frame costs a Tauri round trip, a file write and a `meshly-core-client`
 * spawn, so this is deliberately coarse and gets coarser on failure. Scanning a
 * QR takes about a second of steady pointing; 700 ms is enough to feel live,
 * and backing off to 3 s costs nothing once the user is still hunting for the
 * code.
 */
const SCAN_INTERVAL_MS = 700
const SCAN_BACKOFF_MS = 3_000
/** Stop entirely after this many consecutive misses rather than spin forever. */
const MAX_CONSECUTIVE_MISSES = 40

/**
 * Grab frames from the system camera and hand each one to the Rust decoder.
 *
 * Decoding a frame per animation frame would shell out to the sidecar far too
 * often, so this samples on a timer and keeps only the most recent frame. It
 * also has to cope with a machine with no camera at all: `getUserMedia`
 * rejecting is a normal state, not an error worth shouting about, so the
 * camera section simply does not render.
 */
function CameraScan({ onFrame, disabled }: CameraProps) {
  const { t } = useTranslation()
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const [available, setAvailable] = useState(false)

  useEffect(() => {
    if (disabled) return
    let cancelled = false
    async function open() {
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        })
        if (cancelled) {
          media.getTracks().forEach((t) => t.stop())
          return
        }
        stream.current = media
        if (video.current) {
          video.current.srcObject = media
          await video.current.play()
        }
        setAvailable(true)
      } catch {
        // No camera, or permission declined. The paste and file paths remain.
        setAvailable(false)
      }
    }
    void open()
    return () => {
      cancelled = true
      stream.current?.getTracks().forEach((t) => t.stop())
      stream.current = null
    }
  }, [disabled])

  useEffect(() => {
    if (!available) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    let misses = 0

    const tick = async () => {
      if (stopped) return
      const el = video.current
      if (el && el.readyState >= el.HAVE_CURRENT_DATA) {
        const shot = canvas.current ?? document.createElement('canvas')
        canvas.current = shot
        shot.width = el.videoWidth
        shot.height = el.videoHeight
        const ctx = shot.getContext('2d')
        if (ctx) {
          ctx.drawImage(el, 0, 0)
          const blob = await new Promise<Blob | null>((resolve) => {
            shot.toBlob(resolve, 'image/png')
          })
          if (blob && !stopped && (await onFrame(new Uint8Array(await blob.arrayBuffer())))) {
            // A code was read; stop scanning rather than keep paying for frames.
            stopped = true
            return
          }
        }
      }
      misses += 1
      if (misses >= MAX_CONSECUTIVE_MISSES) {
        // No camera aimed at a code for ~2 minutes. Give up instead of
        // spawning a process forever in the background.
        setAvailable(false)
        return
      }
      const delay = misses < 3 ? SCAN_INTERVAL_MS : SCAN_BACKOFF_MS
      timer = setTimeout(() => void tick(), delay)
    }

    timer = setTimeout(() => void tick(), SCAN_INTERVAL_MS)
    return () => {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [available, onFrame])

  if (!available) return null
  return (
    <div className="space-y-1">
      <video ref={video} playsInline muted className="w-full max-h-64 rounded-md bg-black" />
      <p className="text-xs text-muted-foreground">{t('pairing.scanning')}</p>
    </div>
  )
}