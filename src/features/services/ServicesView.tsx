import { useEffect, useMemo, useState } from 'react'
import { listMyServices } from '@/features/devices/devices'
import type { MyServiceRow } from '@/features/devices/api'
import { Button, Card, CardBody, CardHeader, Checkbox, Badge, Input } from '@/components/ui'
import { serviceKey, useEnabledStore } from './store'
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

/** Pick a sensible local port for a service name + kind. v1: fixed map;
 *  later, remember the user's last choice per service in localStorage. */
function defaultLocalPort(service: string, kind: 'tcp' | 'static'): string {
  if (kind === 'static') {
    // HTTP file services: a friendly http port.
    const map: Record<string, string> = {
      files: '127.0.0.1:19090',
      photos: '127.0.0.1:19091',
      share: '127.0.0.1:19092',
    }
    return map[service] ?? '127.0.0.1:19090'
  }
  const map: Record<string, string> = {
    ssh: '127.0.0.1:2222',
    web: '127.0.0.1:19090',
    'lan-db': '127.0.0.1:3307',
    postgres: '127.0.0.1:5432',
  }
  return map[service] ?? '127.0.0.1:0'
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

/** Stable key for a static-folder entry in localStorage. */
function staticKey(name: string): string {
  return `static:${name}`
}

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

export function ServicesView() {
  const [services, setServices] = useState<MyServiceRow[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const enabledMap = useEnabledStore((s) => s.enabled)
  const setEnabled = useEnabledStore((s) => s.setEnabled)
  const [live, setLive] = useState<LiveStatus | null>(null)

  // Static folders the user has configured locally.
  const [statics, setStatics] = useState<LocalStatic[]>([])
  const [newName, setNewName] = useState('')
  const [newDir, setNewDir] = useState('')
  const [newListing, setNewListing] = useState(false)

  useEffect(() => {
    void listMyServices()
      .then((rows) => setServices(rows))
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
    setStatics(loadLocalStatics())
  }, [])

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

  const enabled = useMemo(
    () =>
      services
        ? services.filter((s) => enabledMap[serviceKey(s.deviceId, s.service)])
        : [],
    [services, enabledMap],
  )

  function buildConsumePayload(rows: MyServiceRow[]): ConsumeSelection[] {
    return rows.map((s) => ({
      key: serviceKey(s.deviceId, s.service),
      name: s.service,
      kind: s.kind,
      local_bind: defaultLocalPort(s.service, s.kind),
      target_node_id: s.targetNodeId,
      enabled: true,
    }))
  }

  function buildStaticPayload(): StaticSelection[] {
    return statics.map((s) => ({
      name: s.name,
      root_dir: s.root_dir,
      allow_directory_listing: s.allow_directory_listing,
      shared_secret: s.shared_secret,
    }))
  }

  async function applyAndStart() {
    setErr(null)
    try {
      const consume = enabled.map((s) => ({
        name: s.service,
        local_bind: defaultLocalPort(s.service, s.kind),
        target_node_id: s.targetNodeId,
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

  async function toggleOne(row: MyServiceRow, on: boolean) {
    setEnabled(serviceKey(row.deviceId, row.service), on)
    if (!isTauri()) return
    // Re-derive the full enabled list (now with the toggle applied).
    const next = enabled.filter((s) => s !== row)
    const updated: MyServiceRow[] = on
      ? [...next, row]
      : next
    const payload = buildConsumePayload(updated)
    try {
      await setConsumeEnabled(payload)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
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
      void setStaticServices(buildStaticPayloadFrom(next)).catch((e) =>
        setErr(e instanceof Error ? e.message : String(e)),
      )
    }
  }

  function buildStaticPayloadFrom(rows: LocalStatic[]): StaticSelection[] {
    return rows.map((s) => ({
      name: s.name,
      root_dir: s.root_dir,
      allow_directory_listing: s.allow_directory_listing,
      shared_secret: s.shared_secret,
    }))
  }

  function removeStatic(name: string) {
    const next = statics.filter((s) => s.name !== name)
    setStatics(next)
    saveLocalStatics(next)
    if (isTauri()) {
      void setStaticServices(buildStaticPayloadFrom(next)).catch((e) =>
        setErr(e instanceof Error ? e.message : String(e)),
      )
    }
  }

  function toggleStaticListing(name: string) {
    const next = statics.map((s) =>
      s.name === name ? { ...s, allow_directory_listing: !s.allow_directory_listing } : s,
    )
    setStatics(next)
    saveLocalStatics(next)
    if (isTauri()) {
      void setStaticServices(buildStaticPayloadFrom(next)).catch((e) =>
        setErr(e instanceof Error ? e.message : String(e)),
      )
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>Available services</CardHeader>
        <CardBody>
          {!isTauri() && (
            <div className="field-hint mb-3">
              Tauri shell not detected — running in browser. Toggles are
              persisted to localStorage but won't start the sidecar.
            </div>
          )}
          {services === null && <div className="text-fg-3 text-sm">loading…</div>}
          {services?.length === 0 && (
            <div className="text-fg-3 text-sm">
              No services granted to you yet. Ask a device owner to grant you
              access on <code>meshly.link</code>.
            </div>
          )}
          {services && services.length > 0 && (
            <div className="flex flex-col">
              {services.map((row) => {
                const key = serviceKey(row.deviceId, row.service)
                const on = enabledMap[key] ?? false
                const stats = live?.consume.find((c) => c.name === row.service)?.stats
                return (
                  <div key={key} className="table-row">
                    <Checkbox
                      checked={on}
                      onChange={(v) => void toggleOne(row, v)}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{row.service}</span>
                        <Badge>via {row.deviceName}</Badge>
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
                      <div className="text-fg-3 text-xs font-mono truncate">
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