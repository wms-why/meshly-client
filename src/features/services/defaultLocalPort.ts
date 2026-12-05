import type { ServiceKind } from '@/features/client/tauri'

/**
 * Pick a sensible `127.0.0.1:<port>` for a given (service, kind). v1
 * ships a fixed map; later we'll remember the user's last choice per
 * service in localStorage.
 *
 * SSH forwards default to port 0 (ephemeral) so several of them can
 * coexist on one machine — the engine reports the port it actually bound
 * in `--status`, so a fixed port would only add collisions. A named
 * service still gets a friendly fixed port when one is registered.
 */
export function defaultLocalPort(service: string, kind: ServiceKind): string {
  if (kind === 'static') {
    // HTTP file services: a friendly http port.
    const map: Record<string, string> = {
      files: '127.0.0.1:19090',
      photos: '127.0.0.1:19091',
      share: '127.0.0.1:19092',
    }
    return map[service] ?? '127.0.0.1:19090'
  }
  if (kind === 'ssh') {
    // Let the OS pick: `ssh -p <reported port>` works either way, and a
    // hardcoded 2222 collides as soon as a second host is forwarded.
    return '127.0.0.1:0'
  }
  const map: Record<string, string> = {
    ssh: '127.0.0.1:2222',
    web: '127.0.0.1:19090',
    // Past the 1909x band the `static` map uses, so a host serving both a
    // file share and a dsh tunnel does not collide on first start.
    dsh: '127.0.0.1:19093',
    'lan-db': '127.0.0.1:3307',
    postgres: '127.0.0.1:5432',
  }
  return map[service] ?? '127.0.0.1:0'
}