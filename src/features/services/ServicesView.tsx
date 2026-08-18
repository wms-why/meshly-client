import { useEffect, useMemo, useState } from 'react'
import { listMyServices } from '@/features/devices/devices'
import type { MyServiceRow } from '@/features/devices/api'
import { Button, Card, CardBody, CardHeader, Checkbox, Badge, Input } from '@/components/ui'
import { serviceKey, useEnabledStore } from './store'
import { defaultLocalPort } from './defaultLocalPort'
import { useDirectConnectionsStore } from './directConnectionsStore'
import { DirectConnectCard } from './DirectConnectCard'
import {
  clientStatus,
  isTauri,
  setConsumeEnabled,
  setStaticServices,
  startClient,
  stopClient,
  type ConsumeSelection,
  type LiveStatus,
  type StaticSelection,
} from '@/features/client/tauri'
import type { Session } from '@/features/auth/authClient'

/** A row in the unified "what the sidecar should consume" pipeline. */
interface CandidateRow {
  /** Cloud deviceId or `direct-...` synthetic. */
  id: string
  service: string
  kind: 'tcp' | 'static'
  targetNodeId: string
  /** Pre-resolved bind address (ServicesView owns defaultLocalPort). */
  localBind: string
}

interface Props {
  /**
   * When `null`, the user-layer is hidden — no `/api/me/services` call,
   * no cloud toggle row. The direct-connect card still renders.
   */
  session: Session | null
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

/** Stable key for a static-folder entry in localStorage. */
// (per-row keys were folded into STATIC_STORE; row identity uses `name`.)

interface LocalStatic {
  name: string
  root_dir: string
  allow_directory_listing: boolean
  /** Always present locally; auto-generated if missing. */
  shared_secret: string
}

/** Best-effort random shared secret (16 hex chars). Browser-only. */
function genSecret(): string {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

const STATIC_STORE = 'meshly.static-folders'

function loadLocalStatics(): LocalStatic[] {
  try {
    const text = localStorage.getItem(STATIC_STORE)
    if (!text) return []
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (v): v is LocalStatic =>
          typeof v?.name === 'string' &&
          typeof v?.root_dir === 'string' &&
          typeof v?.shared_secret === 'string',
      )
      .map((v) => ({
        name: v.name,
        root_dir: v.root_dir,
        allow_directory_listing: !!v.allow_directory_listing,
        shared_secret: v.shared_secret,
      }))
  } catch {
    return []
  }
}

function saveLocalStatics(rows: LocalStatic[]): void {
  localStorage.setItem(STATIC_STORE, JSON.stringify(rows))
}

export function ServicesView({ session }: Props) {
  const [services, setServices] = useState<MyServiceRow[] | null>(
    session ? null : [],
  )
  const [err, setErr] = useState<string | null>(null)
  const enabledMap = useEnabledStore((s) => s.enabled)
  const setEnabled = useEnabledStore((s) => s.setEnabled)
  const [live, setLive] = useState<LiveStatus | null>(null)

  // Direct connections live in their own store; pull reactively so
  // ServicesView re-derives the unified candidate list on change.
  const directConnectionsById = useDirectConnectionsStore((s) => s.byId)
  const directConnections = useMemo(
    () => Object.values(directConnectionsById),
    [directConnectionsById],
  )

  // Static folders the user has configured locally.
  const [statics, setStatics] = useState<LocalStatic[]>([])
  const [newName, setNewName] = useState('')
  const [newDir, setNewDir] = useState('')
  const [newListing, setNewListing] = useState(false)

  useEffect(() => {
    if (!session) return
    setServices(null)
    void listMyServices()
      .then((rows) => setServices(rows))
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
    setStatics(loadLocalStatics())
  }, [session])

  // Poll the sidecar status every 2s while running
  useEffect(() => {
    if (!isTauri()) return
    let cancelled = false
    async function tick() {
      try {
        const s = await clientStatus()
        if (!cancelled) setLive(s)
      } catch {
        /* not running in browser dev */
      }
    }
    void tick()
    const id = setInterval(() => void tick(), 2000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [])

  // Unified pipeline: cloud rows + direct rows, dedup by (id, service).
  const candidates: CandidateRow[] = useMemo(() => {
    const out: CandidateRow[] = []
    const seen = new Set<string>()
    const push = (r: CandidateRow) => {
      const k = serviceKey(r.id, r.service)
      if (seen.has(k)) return
      seen.add(k)
      out.push(r)
    }
    for (const s of services ?? []) {
      push({
        id: s.deviceId,
        service: s.service,
        kind: s.kind,
        targetNodeId: s.targetNodeId,
        localBind: defaultLocalPort(s.service, s.kind),
      })
    }
    for (const d of directConnections) {
      push({
        id: d.id,
        service: d.service,
        kind: d.kind,
        targetNodeId: d.targetNodeId,
        localBind: d.localBind,
      })
    }
    return out
  }, [services, directConnections])

  const enabled = useMemo(
    () => candidates.filter((c) => enabledMap[serviceKey(c.id, c.service)]),
    [candidates, enabledMap],
  )

  function buildStaticPayload(): StaticSelection[] {
    return statics.map((s) => ({
      name: s.name,
      root_dir: s.root_dir,
      allow_directory_listing: s.allow_directory_listing,
      shared_secret: s.shared_secret,
    }))
  }

  /** Push the unified candidate list to the sidecar (preserves enabled toggles). */
  async function pushFullConsumeToSidecar() {
    if (!isTauri()) return
    const payload: ConsumeSelection[] = candidates.map((c) => ({
      key: serviceKey(c.id, c.service),
      name: c.service,
      kind: c.kind,
      local_bind: c.localBind,
      target_node_id: c.targetNodeId,
      enabled: !!enabledMap[serviceKey(c.id, c.service)],
    }))
    try {
      await setConsumeEnabled(payload)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  async function applyAndStart() {
    setErr(null)
    try {
      const consume = enabled.map((c) => ({
        name: c.service,
        local_bind: c.localBind,
        target_node_id: c.targetNodeId,
      }))
      const staticSel = buildStaticPayload()
      await stopClient()
      if (consume.length > 0 || staticSel.length > 0) {
        await startClient(consume, staticSel)
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  async function toggleOne(row: CandidateRow, on: boolean) {
    setEnabled(serviceKey(row.id, row.service), on)
    await pushFullConsumeToSidecar()
  }

  function addStatic() {
    setErr(null)
    const name = newName.trim()
    const root = newDir.trim()
    if (!name || !root) {
      setErr('Name and root directory are required')
      return
    }
    if (statics.some((s) => s.name === name)) {
      setErr(`A static folder named ${name} already exists`)
      return
    }
    const next = [
      ...statics,
      { name, root_dir: root, allow_directory_listing: newListing, shared_secret: genSecret() },
    ]
    setStatics(next)
    saveLocalStatics(next)
    setNewName('')
    setNewDir('')
    setNewListing(false)
    if (isTauri()) {
      void setStaticServices(
        next.map((s) => ({
          name: s.name,
          root_dir: s.root_dir,
          allow_directory_listing: s.allow_directory_listing,
          shared_secret: s.shared_secret,
        })),
      ).catch((e) => setErr(e instanceof Error ? e.message : String(e)))
    }
  }

  function removeStatic(name: string) {
    const next = statics.filter((s) => s.name !== name)
    setStatics(next)
    saveLocalStatics(next)
    if (isTauri()) {
      void setStaticServices(
        next.map((s) => ({
          name: s.name,
          root_dir: s.root_dir,
          allow_directory_listing: s.allow_directory_listing,
          shared_secret: s.shared_secret,
        })),
      ).catch((e) => setErr(e instanceof Error ? e.message : String(e)))
    }
  }

  function toggleStaticListing(name: string) {
    const next = statics.map((s) =>
      s.name === name ? { ...s, allow_directory_listing: !s.allow_directory_listing } : s,
    )
    setStatics(next)
    saveLocalStatics(next)
    if (isTauri()) {
      void setStaticServices(
        next.map((s) => ({
          name: s.name,
          root_dir: s.root_dir,
          allow_directory_listing: s.allow_directory_listing,
          shared_secret: s.shared_secret,
        })),
      ).catch((e) => setErr(e instanceof Error ? e.message : String(e)))
    }
  }

  // Helper for the live-status row lookup keyed by service name.
  const liveRowFor = (service: string) =>
    live?.consume.find((c) => c.name === service)

  return (
    <div className="flex flex-col gap-6">
      <DirectConnectCard />

      <Card>
        <CardHeader>Available services</CardHeader>
        <CardBody>
          {!isTauri() && (
            <div className="field-hint mb-3">
              Tauri shell not detected — running in browser. Toggles are
              persisted to localStorage but won't start the sidecar.
            </div>
          )}
          {!session && (
            <div className="field-hint">
              Sign in (link in the sidebar) to view services others have
              shared with you via meshly.link.
            </div>
          )}
          {session && services === null && (
            <div className="text-fg-3 text-sm">loading…</div>
          )}
          {session && services?.length === 0 && (
            <div className="text-fg-3 text-sm">
              No services granted to you yet. Ask a device owner to grant you
              access on <code>meshly.link</code>.
            </div>
          )}
          {candidates.length > 0 && (
            <div className="flex flex-col">
              {candidates.map((row) => {
                const key = serviceKey(row.id, row.service)
                const on = enabledMap[key] ?? false
                const stats = liveRowFor(row.service)?.stats
                const isDirect = row.id.startsWith('direct-')
                return (
                  <div key={key} className="table-row">
                    <Checkbox
                      checked={on}
                      onChange={(v) => void toggleOne(row, v)}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{row.service}</span>
                        {isDirect ? (
                          <Badge variant="warn">direct</Badge>
                        ) : (
                          <Badge>via cloud</Badge>
                        )}
                        {row.kind === 'static' ? (
                          <Badge variant="warn">HTTP file</Badge>
                        ) : (
                          <Badge variant="ok">TCP</Badge>
                        )}
                      </div>
                      <div className="text-fg-3 text-xs font-mono truncate">
                        target: {row.targetNodeId}
                      </div>
                    </div>
                    <div className="text-right font-mono text-xs text-fg-2 min-w-[12ch]">
                      {stats ? (
                        <>
                          ↓ {fmtBytes(stats.bytes_in)}
                          <br />
                          ↑ {fmtBytes(stats.bytes_out)}
                        </>
                      ) : (
                        <span className="text-fg-3">—</span>
                      )}
                    </div>
                    <Badge variant={stats?.active_conns ? 'ok' : 'neutral'}>
                      {stats?.active_conns ?? 0} active
                    </Badge>
                  </div>
                )
              })}
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>Publish static folders</CardHeader>
        <CardBody>
          <div className="field-hint mb-3">
            Each entry serves a local folder over HTTP/1.1 to anyone with
            access via meshly.link. Toggle "browse" to allow directory
            listings.
          </div>
          {statics.length === 0 && (
            <div className="text-fg-3 text-sm mb-3">No folders configured yet.</div>
          )}
          {statics.length > 0 && (
            <div className="flex flex-col mb-4">
              {statics.map((s) => {
                const liveRow = live?.static_services.find((x) => x.name === s.name)
                return (
                  <div key={s.name} className="table-row">
                    <Checkbox
                      checked={s.allow_directory_listing}
                      onChange={() => toggleStaticListing(s.name)}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{s.name}</span>
                        {s.allow_directory_listing ? (
                          <Badge variant="warn">browse on</Badge>
                        ) : (
                          <Badge variant="ok">browse off</Badge>
                        )}
                      </div>
                      <div className="text-fg-3 text-xs font-mono">
                        {s.root_dir}
                      </div>
                    </div>
                    <div className="text-fg-3 text-xs font-mono">
                      {liveRow ? 'live' : '—'}
                    </div>
                    <Button variant="ghost" onClick={() => removeStatic(s.name)}>
                      Remove
                    </Button>
                  </div>
                )
              })}
            </div>
          )}

          <div className="grid gap-2 md:grid-cols-[1fr_2fr_auto] items-end">
            <div className="field">
              <label className="text-xs text-fg-3">Name</label>
              <Input
                placeholder="files"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="text-xs text-fg-3">Root directory</label>
              <Input
                placeholder="/Users/me/photos"
                value={newDir}
                onChange={(e) => setNewDir(e.target.value)}
              />
            </div>
            <Button onClick={addStatic}>Add</Button>
          </div>
          <div className="mt-2">
            <Checkbox
              checked={newListing}
              onChange={setNewListing}
              label="Allow directory listings"
            />
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>Client</CardHeader>
        <CardBody>
          <div className="flex items-center gap-3">
            <Badge variant={live?.running ? 'ok' : 'neutral'}>
              {live?.running ? 'running' : 'stopped'}
            </Badge>
            {live?.node_id && (
              <span className="font-mono text-xs text-fg-3">
                NodeID: {live.node_id}
              </span>
            )}
            <div className="ml-auto flex gap-2">
              <Button
                variant="outline"
                onClick={() => void applyAndStart()}
                disabled={!isTauri()}
              >
                Apply
              </Button>
              <Button
                variant="ghost"
                onClick={() => void stopClient()}
                disabled={!isTauri() || !live?.running}
              >
                Stop
              </Button>
            </div>
          </div>
          {err && <div className="field-hint err mt-3">{err}</div>}
        </CardBody>
      </Card>
    </div>
  )
}