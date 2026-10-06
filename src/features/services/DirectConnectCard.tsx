import { useMemo, useState } from 'react'
import { Button, Card, CardBody, CardHeader, Input, Badge, Checkbox } from '@/components/ui'
import { isValidIrohNodeId, isValidServiceName } from '@/features/devices/devices'
import { serviceKey, useEnabledStore } from './store'
import { defaultLocalPort } from './defaultLocalPort'
import { useDirectConnectionsStore } from './directConnectionsStore'
import {
  isTauri,
  setConsumeEnabled,
  type ConsumeSelection,
  type ServiceKind,
} from '@/features/client/tauri'

/**
 * Manual "paste a NodeID and connect" card. Lives at the top of the
 * Services tab and is the primary affordance for users without a
 * meshly.link account — they can get a friend to share a NodeID and
 * be tunneling in seconds.
 *
 * Pure local state (zustand `useDirectConnectionsStore` +
 * `useEnabledStore`). No `/api/*` calls.
 */
export function DirectConnectCard({ onAdded }: { onAdded?: () => void }) {
  const connectionsById = useDirectConnectionsStore((s) => s.byId)
  const connections = useMemo(
    () => Object.values(connectionsById),
    [connectionsById],
  )
  const add = useDirectConnectionsStore((s) => s.add)
  const remove = useDirectConnectionsStore((s) => s.remove)

  const enabledMap = useEnabledStore((s) => s.enabled)
  const setEnabled = useEnabledStore((s) => s.setEnabled)

  const [service, setService] = useState('ssh')
  const [nodeId, setNodeId] = useState('')
  const [kind, setKind] = useState<ServiceKind>('ssh')
  const [user, setUser] = useState('')
  const [localBind, setLocalBind] = useState(() => defaultLocalPort('ssh', 'ssh'))
  const [err, setErr] = useState<string | null>(null)
  // Which secret was just copied, for the transient button feedback.
  const [copied, setCopied] = useState<string | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr(null)

    const svc = service.trim()
    const nid = nodeId.trim()
    if (!isValidServiceName(svc)) {
      setErr('Service name must be 1–32 chars: lowercase, digits, dashes; no leading/trailing or double-dash.')
      return
    }
    if (!isValidIrohNodeId(nid)) {
      setErr('Node ID must be 56 lowercase alphanumerics (z-base32).')
      return
    }
    const bind = localBind.trim() || defaultLocalPort(svc, kind)
    const loginUser = user.trim()

    const id = add({
      service: svc,
      kind,
      targetNodeId: nid,
      localBind: bind,
      // Both ends must present the same secret; the GUI generates it
      // and the user hands a copy to whoever runs the provider.
      sharedSecret: crypto.getRandomValues(new Uint8Array(8))
        .reduce((acc, b) => acc + b.toString(16).padStart(2, '0'), ''),
      user: kind === 'ssh' && loginUser ? loginUser : null,
      keepaliveSecs: null,
    })
    setEnabled(serviceKey(id, svc), true)
    onAdded?.()

    // Keep the service name for the next entry — users often add
    // multiple services from the same remote.
    setNodeId('')
    setUser('')
    setLocalBind(defaultLocalPort(svc, kind))

    // Push the toggle into the running sidecar if it's up.
    if (isTauri()) {
      try {
        const all = useDirectConnectionsStore.getState().byId
        const rows = Object.values(all)
        const payload: ConsumeSelection[] = rows.map((r) => ({
          key: serviceKey(r.id, r.service),
          name: r.service,
          kind: r.kind,
          local_bind: r.localBind,
          shared_secret: r.sharedSecret,
          user: r.user ?? null,
          keepalive_secs: r.keepaliveSecs ?? null,
          enabled: !!enabledMap[serviceKey(r.id, r.service)],
        }))
        // The just-added row is enabled, so reflect that in the payload.
        const idx = payload.findIndex((p) => p.key === serviceKey(id, svc))
        if (idx >= 0) payload[idx].enabled = true
        await setConsumeEnabled(payload)
      } catch {
        /* user hasn't started the client yet — Apply will pick this up */
      }
    }
  }

  /** Copy text and flash a transient confirmation on the button. */
  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(text)
      window.setTimeout(() => setCopied((c) => (c === text ? null : c)), 1500)
    } catch {
      setErr('Clipboard unavailable — select and copy the secret manually')
    }
  }

  function toggleOne(id: string, svc: string, on: boolean) {
    setEnabled(serviceKey(id, svc), on)
    if (!isTauri()) return
    // Re-derive the full enabled list for the sidecar (only direct rows here).
    const all = useDirectConnectionsStore.getState().byId
    const rows = Object.values(all).map((r) => ({
      key: serviceKey(r.id, r.service),
      name: r.service,
      kind: r.kind,
      local_bind: r.localBind,
      shared_secret: r.sharedSecret,
      user: r.user ?? null,
      keepalive_secs: r.keepaliveSecs ?? null,
      enabled: !!useEnabledStore.getState().enabled[serviceKey(r.id, r.service)],
    }))
    void setConsumeEnabled(rows).catch(() => {})
  }

  return (
    <Card>
      <CardHeader>Direct connect by NodeID</CardHeader>
      <CardBody>
        <p className="field-hint mb-4">
          Paste a NodeID shared by a friend and connect — no meshly.link
          account needed.
        </p>

        <form onSubmit={submit} className="grid gap-3 md:grid-cols-[110px_120px_1fr_170px_150px_auto] items-end">
          <Field label="Name">
            <Input
              placeholder="home"
              value={service}
              onChange={(e) => setService(e.target.value)}
              maxLength={32}
            />
          </Field>
          <Field label="Kind">
            <select
              className="w-full h-9 rounded-md border border-fg-3/30 bg-transparent px-2 text-sm"
              value={kind}
              onChange={(e) => {
                const next = e.target.value as ServiceKind
                setKind(next)
                // Re-suggest a bind for the new kind: SSH wants an
                // ephemeral port, TCP a memorable fixed one.
                setLocalBind(defaultLocalPort(service.trim() || 'ssh', next))
              }}
            >
              <option value="ssh">SSH</option>
              <option value="tcp">TCP</option>
              <option value="static">HTTP file</option>
            </select>
          </Field>
          <Field label="Target NodeID">
            <Input
              placeholder="iroh NodeID (56 lowercase alphanumerics)"
              value={nodeId}
              onChange={(e) => setNodeId(e.target.value)}
              className="font-mono text-xs"
            />
          </Field>
          <Field label={kind === 'ssh' ? 'Local port (0 = any)' : 'Local bind'}>
            <Input
              placeholder={defaultLocalPort('home', kind)}
              value={localBind}
              onChange={(e) => setLocalBind(e.target.value)}
              className="font-mono text-xs"
            />
          </Field>
          {kind === 'ssh' && (
            <Field label="User (optional)">
              <Input
                placeholder="ubuntu"
                value={user}
                onChange={(e) => setUser(e.target.value)}
                className="font-mono text-xs"
              />
            </Field>
          )}
          <Button type="submit">Add</Button>
        </form>

        {err && <div className="field-hint err mt-3">{err}</div>}

        {connections.length > 0 && (
          <div className="mt-4 flex flex-col">
            {connections.map((c) => {
              const key = serviceKey(c.id, c.service)
              const on = enabledMap[key] ?? false
              return (
                <div key={c.id} className="table-row">
                  <Checkbox
                    checked={on}
                    onChange={(v) => toggleOne(c.id, c.service, v)}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{c.service}</span>
                      <Badge variant="warn">direct</Badge>
                      {c.kind === 'ssh' ? (
                        <Badge variant="ok">SSH</Badge>
                      ) : c.kind === 'static' ? (
                        <Badge variant="warn">HTTP file</Badge>
                      ) : (
                        <Badge variant="ok">TCP</Badge>
                      )}
                    </div>
                    <div className="text-fg-3 text-xs font-mono truncate">
                      target: {c.targetNodeId}
                    </div>
                    <div className="text-fg-3 text-xs font-mono">
                      local: {c.localBind}
                      {c.user ? ` · user: ${c.user}` : ''}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    onClick={() => void copyText(c.sharedSecret)}
                    title="Copy the shared secret to give to the provider"
                  >
                    {copied === c.sharedSecret ? 'copied' : 'copy secret'}
                  </Button>
                  <Button variant="ghost" onClick={() => remove(c.id)}>
                    Remove
                  </Button>
                </div>
              )
            })}
          </div>
        )}
      </CardBody>
    </Card>
  )
}

function Field({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="field">
      <label className="text-xs text-fg-2 font-medium">{label}</label>
      {children}
    </div>
  )
}