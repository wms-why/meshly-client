/**
 * Meshly-web API type contracts (mirror of devices.feature types).
 */
import type { ServiceKind } from '@/features/client/tauri'

export interface Device {
  id: string
  userId: string
  name: string
  irohNodeId: string
  createdAt: number
  lastSeenAt: number | null
}

export interface MyServiceRow {
  service: string
  /**
   * The service type on the provider: 'tcp' for a generic `[[expose]]`
   * service, 'static' for an HTTP file service, 'ssh' for an `[[ssh]]`
   * service. Mirrors `kind` in meshly-web's `service_grant` table.
   */
  kind: ServiceKind
  deviceId: string
  deviceName: string
  targetNodeId: string
  grantedByUserId: string
  expiresAt: number | null
  grantedAt: number
}

export interface RegisterResult {
  ok: boolean
  id?: string
  reason?: string
}
