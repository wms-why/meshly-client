import { api } from '@/lib/api'
import type { Device, MyServiceRow, RegisterResult } from './api'

export function listMyDevices(): Promise<Device[]> {
  return api<Device[]>('/api/me/devices')
}

export function listMyServices(): Promise<MyServiceRow[]> {
  return api<MyServiceRow[]>('/api/me/services')
}

export function registerDevice(name: string, irohNodeId: string): Promise<RegisterResult> {
  return api<RegisterResult>('/api/devices/register', {
    method: 'POST',
    body: { name, irohNodeId },
  })
}

const NODE_ID_RE = /^[a-z0-9]{52,64}$/

export function isValidIrohNodeId(s: string): boolean {
  return NODE_ID_RE.test(s)
}

const SERVICE_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/

export function isValidServiceName(s: string): boolean {
  if (s.length < 1 || s.length > 32) return false
  if (!SERVICE_RE.test(s)) return false
  if (s.includes('--')) return false
  if (RESERVED.has(s)) return false
  return true
}

const RESERVED = new Set([
  'relay', 'status', 'reload', 'admin', 'metrics', 'ping',
])
