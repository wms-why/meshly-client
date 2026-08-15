import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'

/**
 * Tracks which consume entries the user wants to bring up. The set is
 * keyed by `${deviceId}:${service}` so different services on the same
 * device are independent. Persisted to localStorage so reloads don't
 * forget the user's choices.
 */
interface EnabledState {
  enabled: Record<string, boolean>
  setEnabled: (key: string, on: boolean) => void
  bulkSet: (entries: Array<{ key: string; on: boolean }>) => void
  isEnabled: (key: string) => boolean
}

export const useEnabledStore = create<EnabledState>()(
  persist(
    (set, get) => ({
      enabled: {},
      setEnabled: (key, on) =>
        set((s) => ({ enabled: { ...s.enabled, [key]: on } })),
      bulkSet: (entries) =>
        set((s) => {
          const next = { ...s.enabled }
          for (const e of entries) next[e.key] = e.on
          return { enabled: next }
        }),
      isEnabled: (key) => get().enabled[key] ?? false,
    }),
    {
      name: 'meshly.enabled-services',
      storage: createJSONStorage(() => localStorage),
    },
  ),
)

export function serviceKey(deviceId: string, service: string): string {
  return `${deviceId}:${service}`
}
