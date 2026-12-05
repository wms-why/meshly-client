/**
 * The per-service HMAC secret map, shared by every surface that needs one.
 *
 * There is no secret-exchange API between two machines, so the GUI owns this
 * map: it generates a secret per service, shows it with a copy button, and the
 * operator pastes the same value into the provider's config. A pairing payload
 * is simply the one case where the value arrives instead of being typed.
 *
 * Extracted from `ServicesView` because a pairing import has to write here too,
 * and the consume pipeline reads from here rather than from the row itself.
 */

const SECRET_STORE = 'meshly.service-secrets'

/** Load every stored secret, dropping anything that is not a string. */
export function loadSecrets(): Record<string, string> {
  try {
    const text = localStorage.getItem(SECRET_STORE)
    if (!text) return {}
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    )
  } catch {
    return {}
  }
}

/**
 * Write one secret and return the updated map.
 *
 * Returns the new map rather than mutating so a React caller can treat it as
 * the single source of truth for the next render. Keyed, never overwritten
 * implicitly: regenerating a secret invalidates every live tunnel for that
 * service, so the caller has to mean it.
 */
export function saveSecret(key: string, value: string): Record<string, string> {
  const next = { ...loadSecrets(), [key]: value }
  try {
    localStorage.setItem(SECRET_STORE, JSON.stringify(next))
  } catch {
    /* private-mode storage refusals surface as "the secret did not stick" */
  }
  return next
}