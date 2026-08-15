import { useEffect, useMemo, useState } from 'react'
import { listMyServices } from '@/features/devices/devices'
import type { MyServiceRow } from '@/features/devices/api'
import { Button, Card, CardBody, CardHeader, Checkbox, Badge } from '@/components/ui'
import { serviceKey, useEnabledStore } from './store'
import {
  clientStatus,
  isTauri,
  setConsumeEnabled,
  startClient,
  stopClient,
  type LiveStatus,
} from '@/features/client/tauri'

/** Pick a sensible local port for a service name. v1: fixed map; later,
 *  remember the user's last choice per service in localStorage. */
function defaultLocalPort(service: string): string {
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

export function ServicesView() {
  const [services, setServices] = useState<MyServiceRow[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const enabledMap = useEnabledStore((s) => s.enabled)
  const setEnabled = useEnabledStore((s) => s.setEnabled)
  const [live, setLive] = useState<LiveStatus | null>(null)

  useEffect(() => {
    void listMyServices()
      .then(setServices)
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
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

  async function applyAndStart() {
    setErr(null)
    try {
      const payload = enabled.map((s) => ({
        name: s.service,
        local_bind: defaultLocalPort(s.service),
        target_node_id: s.targetNodeId,
      }))
      await stopClient()
      if (payload.length > 0) await startClient(payload)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    }
  }

  async function toggleOne(row: MyServiceRow, on: boolean) {
    setEnabled(serviceKey(row.deviceId, row.service), on)
    if (!isTauri()) return
    const next = enabled.map((s) => ({
      key: serviceKey(s.deviceId, s.service),
      name: s.service,
      local_bind: defaultLocalPort(s.service),
      target_node_id: s.targetNodeId,
      enabled: true,
    }))
    // include the one we just toggled
    const just = {
      key: serviceKey(row.deviceId, row.service),
      name: row.service,
      local_bind: defaultLocalPort(row.service),
      target_node_id: row.targetNodeId,
      enabled: on,
    }
    const filtered = next.filter((x) => x.key !== just.key)
    if (on) filtered.push(just)
    try {
      await setConsumeEnabled(filtered)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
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
          {err && <div className="field-hint err mt-3">{err}</div>}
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
        </CardBody>
      </Card>
    </div>
  )
}
