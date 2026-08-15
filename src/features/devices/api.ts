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
