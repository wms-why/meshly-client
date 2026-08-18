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
  const [localBind, setLocalBind] = useState(() => defaultLocalPort('ssh', 'tcp'))
  const [err, setErr] = useState<string | null>(null)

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
    const bind = localBind.trim() || defaultLocalPort(svc, 'tcp')

    const id = add({ service: svc, kind: 'tcp', targetNodeId: nid, localBind: bind })
    setEnabled(serviceKey(id, svc), true)
    onAdded?.()

    // Keep the service name for the next entry — users often add
    // multiple services from the same remote.
    setNodeId('')
    setLocalBind(defaultLocalPort(svc, 'tcp'))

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
          target_node_id: r.targetNodeId,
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
      target_node_id: r.targetNodeId,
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

        <form onSubmit={submit} className="grid gap-3 md:grid-cols-[120px_1fr_180px_auto] items-end">
          <Field label="Name">
            <Input
              placeholder="ssh"
              value={service}
              onChange={(e) => setService(e.target.value)}
              maxLength={32}
            />
          </Field>
          <Field label="Target NodeID">
            <Input
              placeholder="iroh NodeID (56 lowercase alphanumerics)"
              value={nodeId}
              onChange={(e) => setNodeId(e.target.value)}
              className="font-mono text-xs"
            />
          </Field>
          <Field label="Local bind">
            <Input
              placeholder="127.0.0.1:2222"
              value={localBind}
              onChange={(e) => setLocalBind(e.target.value)}
              className="font-mono text-xs"
            />
          </Field>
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
                    </div>
                    <div className="text-fg-3 text-xs font-mono truncate">
                      target: {c.targetNodeId}
                    </div>
                    <div className="text-fg-3 text-xs font-mono">
                      local: {c.localBind}
                    </div>
                  </div>
                  <span />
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