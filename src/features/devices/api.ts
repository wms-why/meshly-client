/**
 * Meshly-web API type contracts (mirror of devices.feature types).
 */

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
  /** 'tcp' for an exposed TCP service, 'static' for an HTTP file service. */
  kind: 'tcp' | 'static'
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
