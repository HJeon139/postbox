// Whose quota a persona’s turns use (#442): its backend’s account. Each place a backend runs, this computer or a host,
// has a key of its own (`backend`, or `backend@host`), and a place signed in to the same account as another uses that
// one’s key (#2484): its record in the state’s quota says which, as `as` (server/quota-accounts.mjs). The server marks
// agents out of quota by it (server/turn-quota.mjs), and keeps each backend’s usage under it, so the page’s bars and an
// agent’s row agree (designs/architecture/adapters.md, “Quota: each backend’s usage, in the composer”).

/** The place a persona’s turns run: its backend, and its host, if any. @param {any} persona @returns {string} */
export function placeKeyOf(persona) {
  const backend = persona?.backend ?? 'mock';
  const host = persona?.remote?.hostId;
  return typeof host === 'string' && host ? `${backend}@${host}` : backend;
}

/**
 * Whose quota a persona’s turns use: its place’s key, or the key its place shares an account with, as the quotas say.
 * Without the quotas, its place’s. @param {any} persona @param {Record<string, any> | null} [quotas]
 */
export function quotaKeyOf(persona, quotas) {
  const place = placeKeyOf(persona);
  const as = quotas?.[place]?.as;
  return typeof as === 'string' && as ? as : place;
}

/** A key’s backend and host. @param {string} key @returns {{ backend: string, host: string | null }} */
export function placeOfKey(key) {
  const at = key.indexOf('@');
  return at < 0 ? { backend: key, host: null } : { backend: key.slice(0, at), host: key.slice(at + 1) };
}
