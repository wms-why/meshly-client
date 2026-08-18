import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

/**
 * User-managed direct connections — entries the GUI keeps entirely on
 * this machine (no meshly.link account, no DB row, just localStorage).
 *
 * Drives <DirectConnectCard>. Each row carries enough info for the
 * consume pipeline in <ServicesView> to build a ConsumeInput without
 * any server round-trip.
 *
 * `id` is `direct-${nodeId.slice(0,8)}-${service}` so it cannot
 * collide with cloud `deviceId`s and shares the `serviceKey(id, service)`
 * toggle key space with the cloud-backed rows.
 */
export interface DirectConnection {
  id: string
  service: string
  /** v1 only emits 'tcp'; 'static' is reserved for a future iteration. */
  kind: 'tcp' | 'static'
  targetNodeId: string
  localBind: string
  createdAt: number
}

interface DirectConnectionsState {
  byId: Record<string, DirectConnection>
  add: (c: Omit<DirectConnection, 'id' | 'createdAt'>) => string
  remove: (id: string) => void
}

export function makeDirectId(nodeId: string, service: string): string {
  return `direct-${nodeId.slice(0, 8)}-${service}`
}

export const useDirectConnectionsStore = create<DirectConnectionsState>()(
  persist(
    (set) => ({
      byId: {},
      add: (c) => {
        const id = makeDirectId(c.targetNodeId, c.service)
        set((s) => ({
          byId: { ...s.byId, [id]: { ...c, id, createdAt: Date.now() } },
        }))
        return id
      },
      remove: (id) =>
        set((s) => {
          if (!(id in s.byId)) return s
          const next = { ...s.byId }
          delete next[id]
          return { byId: next }
        }),
    }),
    {
      name: 'meshly.direct-connections',
      storage: createJSONStorage(() => localStorage),
    },
  ),
)