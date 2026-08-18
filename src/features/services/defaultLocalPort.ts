/**
 * Pick a sensible `127.0.0.1:<port>` for a given (service, kind). v1
 * ships a fixed map; later we'll remember the user's last choice per
 * service in localStorage.
 */
export function defaultLocalPort(service: string, kind: 'tcp' | 'static'): string {
  if (kind === 'static') {
    // HTTP file services: a friendly http port.
    const map: Record<string, string> = {
      files: '127.0.0.1:19090',
      photos: '127.0.0.1:19091',
      share: '127.0.0.1:19092',
    }
    return map[service] ?? '127.0.0.1:19090'
  }
  const map: Record<string, string> = {
    ssh: '127.0.0.1:2222',
    web: '127.0.0.1:19090',
    'lan-db': '127.0.0.1:3307',
    postgres: '127.0.0.1:5432',
  }
  return map[service] ?? '127.0.0.1:0'
}