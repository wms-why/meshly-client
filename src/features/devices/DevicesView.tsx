import { useEffect, useState } from 'react'
import { listMyDevices, registerDevice, isValidIrohNodeId } from './devices'
import type { Device } from './api'
import { Button, Card, CardBody, CardHeader, Input, Badge } from '@/components/ui'

export function DevicesView({ prefillNodeId }: { prefillNodeId?: string }) {
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [nodeId, setNodeId] = useState(prefillNodeId ?? '')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void listMyDevices()
      .then(setDevices)
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
  }, [])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr(null)
    setBusy(true)
    try {
      if (!isValidIrohNodeId(nodeId)) {
        throw new Error('Node ID must be 52–64 lowercase alphanumerics')
      }
      if (!name.trim()) throw new Error('Name is required')
      const r = await registerDevice(name.trim(), nodeId.trim())
      if (!r.ok) throw new Error(r.reason ?? 'register failed')
      setName('')
      setNodeId('')
      setDevices(await listMyDevices())
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>Register a device</CardHeader>
        <CardBody>
          <form onSubmit={submit} className="flex flex-col gap-3">
            <p className="text-fg-3 text-sm">
              Paste your device's iroh NodeID and a friendly name. The NodeID
              lives in <code>~/.config/meshly-core/identity.key</code> on the
              device — print it with{' '}
              <code className="font-mono text-xs">meshly-core-client id --base32</code>.
            </p>
            <Input
              placeholder="Device name (e.g. my-macbook)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={64}
            />
            <Input
              placeholder="iroh NodeID (52–64 lowercase alphanumerics)"
              value={nodeId}
              onChange={(e) => setNodeId(e.target.value)}
              className="font-mono text-xs"
            />
            {err && <div className="field-hint err">{err}</div>}
            <div>
              <Button type="submit" disabled={busy}>
                {busy ? '…' : 'Register'}
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>My devices</CardHeader>
        <CardBody>
          {devices === null && <div className="text-fg-3 text-sm">loading…</div>}
          {devices?.length === 0 && (
            <div className="text-fg-3 text-sm">
              No devices yet. Register one above.
            </div>
          )}
          {devices && devices.length > 0 && (
            <div className="flex flex-col">
              {devices.map((d) => (
                <div key={d.id} className="table-row">
                  <span className="status-dot ok" />
                  <div className="min-w-0">
                    <div className="font-medium truncate">{d.name}</div>
                    <div className="text-fg-3 text-xs font-mono truncate">
                      {d.irohNodeId}
                    </div>
                  </div>
                  <Badge>{new Date(d.createdAt).toLocaleDateString()}</Badge>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      void navigator.clipboard.writeText(d.irohNodeId)
                    }}
                  >
                    Copy
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  )
}
