import { useEffect, useMemo, useState } from 'react'
import { listMyServices } from '@/features/devices/devices'
import type { MyServiceRow } from '@/features/devices/api'
import { Button, Card, CardBody, CardHeader, Checkbox, Badge, Input } from '@/components/ui'
import { serviceKey, useEnabledStore } from './store'
import { loadSecrets } from './secretStore'
import { defaultLocalPort } from './defaultLocalPort'
import { useDirectConnectionsStore } from './directConnectionsStore'
import { DirectConnectCard } from './DirectConnectCard'
import { PairingCard, type PairingImport } from './PairingCard'
import { OpenDshButton } from './OpenDshButton'
import {
  clientStatus,
  isTauri,
  setConsumeEnabled,
  setSshServices,
  setStaticServices,
  sshConnectHint,
  startClient,
  stopClient,
  type ConsumeInput,
  type ConsumeSelection,
  type LiveStatus,
  type ServiceKind,
  type SshSelection,
  type StaticSelection,
} from '@/features/client/tauri'
import type { Session } from '@/features/auth/authClient'

/** A row in the unified "what the sidecar should consume" pipeline. */
interface CandidateRow {
  /** Cloud deviceId or `direct-...` synthetic. */
  id: string
  service: string
  kind: ServiceKind
  targetNodeId: string
  /** Pre-resolved bind address (ServicesView owns defaultLocalPort). */
  localBind: string
  /** HMAC secret both sides must agree on. See SECRET_STORE below. */
  sharedSecret: string
  /** SSH login hint; only used when kind === 'ssh'. */
  user?: string | null
  /** SSH keep-alive override in seconds; only for kind === 'ssh'. */
  keepaliveSecs?: number | null
}

interface Props {
  /**
   * When `null`, the user-layer is hidden — no `/api/me/services` call,
   * no cloud toggle row. The direct-connect card still renders.
   */
  session: Session | null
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

/** One SSH server this device publishes, as `[[ssh]]`. */
interface LocalSsh {
  name: string
  local_addr: string
  /** Optional login hint, echoed back in the engine's startup log. */
  user: string | null
  /** `null` keeps iroh's default keep-alive; `0` disables it. */
  keepalive_secs: number | null
  enabled: boolean
  shared_secret: string
}

const SSH_STORE = 'meshly.ssh-servers'

function loadLocalSshs(): LocalSsh[] {
  try {
    const text = localStorage.getItem(SSH_STORE)
    if (!text) return []
    const parsed = JSON.parse(text)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (v): v is LocalSsh =>
        typeof v?.name === 'string' &&
        typeof v?.local_addr === 'string' &&
        typeof v?.shared_secret === 'string',
    )
  } catch {
    return []
  }
}

function saveLocalSshs(rows: LocalSsh[]): void {
  localStorage.setItem(SSH_STORE, JSON.stringify(rows))
}

/** Best-effort random shared secret (16 hex chars). Browser-only. */
function genSecret(): string {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

const STATIC_STORE = 'meshly.static-folders'

/**
 * Per-service HMAC secrets, keyed by `${deviceId}::${service}`.
 *
 * The engine requires a `shared_secret` on every `[[consume]]`,
 * `[[ssh_forward]]` and `[[ssh]]` row, and it must match on both ends.
 * There is no secret-exchange API between the two machines, so the GUI
 * generates one per service, persists it, and shows it with a copy
 * button — the operator pastes the same value into the provider's
 * config. Regenerating a secret invalidates every existing tunnel for
 * that service, so the map is keyed and never overwritten implicitly.
 */
// The secret map itself lives in ./secretStore now: a pairing import writes to
// it too, so it cannot stay private to this view.
const SECRET_STORE = 'meshly.service-secrets'

function saveSecrets(secrets: Record<string, string>): void {
  localStorage.setItem(SECRET_STORE, JSON.stringify(secrets))
}

/** Stable key for a candidate row's secret. */
function secretKey(id: string, service: string): string {
  return `${id}::${service}`
}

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

  // SSH servers this device publishes, and the form for a new one.
  const [sshs, setSshs] = useState<LocalSsh[]>([])
  const [newSshName, setNewSshName] = useState('')
  const [newSshAddr, setNewSshAddr] = useState('127.0.0.1:22')
  const [newSshUser, setNewSshUser] = useState('')
  const [newSshEnabled, setNewSshEnabled] = useState(true)

  // Per-service HMAC secrets, generated on demand and persisted.
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  // Which secret was just copied to the clipboard, for the transient
  // "copied" affordance on its button.
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => {
    if (!session) return
    setServices(null)
    void listMyServices()
      .then((rows) => setServices(rows))
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
    setStatics(loadLocalStatics())
    setSshs(loadLocalSshs())
  }, [session])

  // Secrets and published SSH servers are local-only, so load them
  // regardless of session — the direct-connect card must work signed out.
  useEffect(() => {
    setSecrets(loadSecrets())
    setSshs(loadLocalSshs())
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
    // A row without a secret yet gets an empty one here; the user
    // generates it from the row's Copy/Regenerate control, and the
    // Rust side rejects an empty secret loudly rather than silently.
    const secretFor = (id: string, service: string) => secrets[secretKey(id, service)] ?? ''
    for (const s of services ?? []) {
      push({
        id: s.deviceId,
        service: s.service,
        kind: s.kind,
        targetNodeId: s.targetNodeId,
        localBind: defaultLocalPort(s.service, s.kind),
        sharedSecret: secretFor(s.deviceId, s.service),
      })
    }
    for (const d of directConnections) {
      push({
        id: d.id,
        service: d.service,
        kind: d.kind,
        targetNodeId: d.targetNodeId,
        localBind: d.localBind,
        // A direct row created before secrets existed falls back to the
        // per-row secret so those entries keep working.
        sharedSecret: d.sharedSecret || secretFor(d.id, d.service),
        user: d.user,
        keepaliveSecs: d.keepaliveSecs,
      })
    }
    return out
  }, [services, directConnections, secrets])

  function buildStaticPayload(): StaticSelection[] {
    return statics.map((s) => ({
      name: s.name,
      root_dir: s.root_dir,
      allow_directory_listing: s.allow_directory_listing,
      shared_secret: s.shared_secret,
    }))
  }

  function buildSshPayload(): SshSelection[] {
    return sshs.map((s) => ({
      name: s.name,
      local_addr: s.local_addr,
      shared_secret: s.shared_secret,
      user: s.user,
      keepalive_secs: s.keepalive_secs,
      enabled: s.enabled,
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
      shared_secret: c.sharedSecret,
      user: c.user ?? null,
      keepalive_secs: c.keepaliveSecs ?? null,
      enabled: !!enabledMap[serviceKey(c.id, c.service)],
    }))
    try {
      await setConsumeEnabled(payload)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  /**
   * Split consume rows into the two engine tables.
   *
   * The engine has no `kind` field — the *table* is the encoding — so
   * the routing lives here and in `Supervisor::set_consume_enabled`.
   * `kind === 'ssh'` becomes an `[[ssh_forward]]` row (which may carry a
   * login hint and keep-alive); everything else a plain `[[consume]]`.
   */
  function splitConsume(rows: ConsumeSelection[]): {
    consume: ConsumeInput[]
    sshForward: ConsumeInput[]
  } {
    const consume: ConsumeInput[] = []
    const sshForward: ConsumeInput[] = []
    for (const r of rows) {
      if (!r.enabled) continue
      const target = r.kind === 'ssh' ? sshForward : consume
      target.push({
        name: r.name,
        local_bind: r.local_bind,
        shared_secret: r.shared_secret,
      })
    }
    return { consume, sshForward }
  }

  /** Generate (or regenerate) the HMAC secret for one row. */
  function regenerateSecret(row: CandidateRow) {
    const next = { ...secrets, [secretKey(row.id, row.service)]: genSecret() }
    setSecrets(next)
    saveSecrets(next)
    void pushFullConsumeToSidecar()
  }

  async function copySecret(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(text)
      window.setTimeout(() => setCopied((c) => (c === text ? null : c)), 1500)
    } catch {
      setErr('Clipboard unavailable — select and copy the secret manually')
    }
  }

  async function applyAndStart() {
    setErr(null)
    try {
      const payload = candidates.map((c) => ({
        key: serviceKey(c.id, c.service),
        name: c.service,
        kind: c.kind,
        local_bind: c.localBind,
        shared_secret: c.sharedSecret,
        user: c.user ?? null,
        keepalive_secs: c.keepaliveSecs ?? null,
        enabled: !!enabledMap[serviceKey(c.id, c.service)],
      }))
      const { consume, sshForward } = splitConsume(payload)
      const staticSel = buildStaticPayload()
      const sshSel = buildSshPayload()
      await stopClient()
      if (consume.length > 0 || sshForward.length > 0 || staticSel.length > 0 || sshSel.length > 0) {
        await startClient(consume, staticSel, sshSel, sshForward)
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

  // -- Published SSH servers ([[ssh]]) ---------------------------------

  function pushSsh(rows: LocalSsh[]) {
    if (!isTauri()) return
    void setSshServices(
      rows.map((s) => ({
        name: s.name,
        local_addr: s.local_addr,
        shared_secret: s.shared_secret,
        user: s.user,
        keepalive_secs: s.keepalive_secs,
        enabled: s.enabled,
      })),
    ).catch((e) => setErr(e instanceof Error ? e.message : String(e)))
  }

  function addSsh() {
    setErr(null)
    const name = newSshName.trim()
    const addr = newSshAddr.trim()
    if (!name || !addr) {
      setErr('Name and SSH address are required')
      return
    }
    if (sshs.some((s) => s.name === name)) {
      setErr(`An SSH service named ${name} already exists`)
      return
    }
    if (candidates.some((c) => c.service === name)) {
      // The engine puts every table in one name namespace, so an
      // [[ssh]] colliding with a consume row would be rejected there.
      setErr(`Service name ${name} is already used by another service`)
      return
    }
    const user = newSshUser.trim()
    const next: LocalSsh[] = [
      ...sshs,
      {
        name,
        local_addr: addr,
        user: user || null,
        keepalive_secs: null,
        enabled: newSshEnabled,
        shared_secret: genSecret(),
      },
    ]
    setSshs(next)
    saveLocalSshs(next)
    setNewSshName('')
    setNewSshUser('')
    setNewSshEnabled(true)
    pushSsh(next)
  }

  function removeSsh(name: string) {
    const next = sshs.filter((s) => s.name !== name)
    setSshs(next)
    saveLocalSshs(next)
    pushSsh(next)
  }

  function toggleSsh(name: string) {
    const next = sshs.map((s) => (s.name === name ? { ...s, enabled: !s.enabled } : s))
    setSshs(next)
    saveLocalSshs(next)
    pushSsh(next)
  }

  /** Runtime state for a forwarded service, as reported by the engine. */
  const runtimeFor = (service: string) => live?.runtime?.consumers?.[service]

  /**
   * A pairing import lands in the same direct-connection store as a
   * hand-typed NodeID, so it only has to enable its row and push — no second
   * code path into the sidecar, and nothing that reads the cloud session.
   */
  async function onPairingImported(imported: PairingImport) {
    setErr(null)
    setEnabled(imported.key, true)
    // PairingCard already wrote the secret; re-read so the derived candidate
    // list stops seeing an empty one on this render.
    setSecrets(loadSecrets())
    try {
      await applyAndStart()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <DirectConnectCard />
      <PairingCard onImported={(imported) => void onPairingImported(imported)} />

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
                const runtime = runtimeFor(row.service)
                const isDirect = row.id.startsWith('direct-')
                // An SSH forward may bind an ephemeral port, so the
                // address the engine reports is the only one that has
                // a real port in it.
                const hint =
                  row.kind === 'ssh'
                    ? sshConnectHint(runtime?.local_addr, row.user)
                    : null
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
                        ) : row.kind === 'ssh' ? (
                          <Badge variant="ok">SSH</Badge>
                        ) : (
                          <Badge variant="ok">TCP</Badge>
                        )}
                        {runtime?.state === 'live' && <Badge variant="ok">live</Badge>}
                        {runtime?.state === 'failed' && <Badge variant="danger">failed</Badge>}
                      </div>
                      <OpenDshButton
                        service={row.service}
                        sharedSecret={row.sharedSecret}
                        runtime={runtime}
                      />
                      <div className="text-fg-3 text-xs font-mono truncate">
                        target: {row.targetNodeId}
                      </div>
                      {hint && (
                        <div className="text-fg-2 text-xs font-mono truncate">
                          {hint}
                        </div>
                      )}
                      {runtime?.last_error && (
                        <div className="text-err text-xs truncate">
                          {runtime.last_error}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      {row.sharedSecret ? (
                        <Button
                          variant="ghost"
                          onClick={() => void copySecret(row.sharedSecret)}
                          title="Copy the shared secret for this service"
                        >
                          {copied === row.sharedSecret ? 'copied' : 'copy secret'}
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          onClick={() => regenerateSecret(row)}
                          title="Generate the HMAC secret both sides must share"
                        >
                          set secret
                        </Button>
                      )}
                    </div>
                    <div className="text-right font-mono text-xs text-fg-2 min-w-[12ch]">
                      {runtime ? (
                        <>
                          {runtime.mode ?? '—'}
                          <br />
                          {runtime.forwarded_streams ?? 0} streams
                        </>
                      ) : (
                        <span className="text-fg-3">—</span>
                      )}
                    </div>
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
        <CardHeader>Publish SSH servers</CardHeader>
        <CardBody>
          <div className="field-hint mb-3">
            Share this machine&apos;s sshd with anyone who has access via
            meshly.link. Peers reach it as an SSH service: they can forward it
            to a local port, or connect with <code>ssh -p &lt;port&gt; …</code>.
            The secret must match on both sides.
          </div>
          {sshs.length === 0 && (
            <div className="text-fg-3 text-sm mb-3">
              No SSH servers configured yet.
            </div>
          )}
          {sshs.length > 0 && (
            <div className="flex flex-col mb-4">
              {sshs.map((s) => {
                const liveRow = live?.ssh?.find((x) => x.name === s.name)
                return (
                  <div key={s.name} className="table-row">
                    <Checkbox
                      checked={s.enabled}
                      onChange={() => toggleSsh(s.name)}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{s.name}</span>
                        <Badge variant="ok">SSH</Badge>
                        {s.user && (
                          <Badge variant="neutral">user: {s.user}</Badge>
                        )}
                      </div>
                      <div className="text-fg-3 text-xs font-mono truncate">
                        {s.local_addr}
                        {typeof s.keepalive_secs === 'number' &&
                          s.keepalive_secs > 0 &&
                          ` · keep-alive ${s.keepalive_secs}s`}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      onClick={() => void copySecret(s.shared_secret)}
                      title="Copy the shared secret to hand to the other side"
                    >
                      {copied === s.shared_secret ? 'copied' : 'copy secret'}
                    </Button>
                    <div className="text-fg-3 text-xs font-mono">
                      {liveRow ? 'live' : '—'}
                    </div>
                    <Button variant="ghost" onClick={() => removeSsh(s.name)}>
                      Remove
                    </Button>
                  </div>
                )
              })}
            </div>
          )}

          <div className="grid gap-2 md:grid-cols-[1fr_1fr_1fr_auto] items-end">
            <div className="field">
              <label className="text-xs text-fg-3">Name</label>
              <Input
                placeholder="home"
                value={newSshName}
                onChange={(e) => setNewSshName(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="text-xs text-fg-3">Local sshd</label>
              <Input
                placeholder="127.0.0.1:22"
                value={newSshAddr}
                onChange={(e) => setNewSshAddr(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="text-xs text-fg-3">User (optional)</label>
              <Input
                placeholder="ubuntu"
                value={newSshUser}
                onChange={(e) => setNewSshUser(e.target.value)}
              />
            </div>
            <Button onClick={addSsh}>Add</Button>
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