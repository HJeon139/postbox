// Keeping a host’s Postbox up to date (#464-b2b; designs/architecture/remote-hosts.md, “Keeping a host up to date”): which state of the
// host’s newest automatic install the page says, from the host’s status (server/remote/host-status.mjs, updateOf).
// The host’s card (hosts-status.mjs) and a turn’s status line (remote.mjs) read it. Nothing here touches the DOM.

/** How long the card says Postbox was put back with a new token (#464-b3). */
const REINSTALLED_SHOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Automatic-install state for the host’s card, or null when nothing needs showing (designs/architecture/remote-hosts.md,
 * “Keeping a host up to date”). Suppresses `failed`/`installing` once connected, limits `reinstalled` to connected hosts
 * within `REINSTALLED_SHOWN_MS` so it doesn’t linger as a stale alarm, and returns null for `busy`/`present`.
 * @param {any} st  the host’s status, or null before Postbox knows of it
 * @param {number} [now]
 * @returns {'failed' | 'installed' | 'reinstalled' | 'installing' | null}
 */
export function updateShown(st, now = Date.now()) {
  const update = st?.update;
  if (!update) return null;
  const connected = st.state === 'connected';
  if (!connected && (update.error || update.outcome === 'failed')) return 'failed';
  if (update.outcome === 'installed') return 'installed';
  if (connected && update.outcome === 'reinstalled' && now - update.at < REINSTALLED_SHOWN_MS) return 'reinstalled';
  if (!connected && update.outcome === 'started') return 'installing';
  return null;
}

/** The version Postbox is installing on the host by itself while the card says so, else null. @param {any} st @returns {string | null} */
export function installingVersion(st) {
  return updateShown(st) === 'installing' ? st.update.version : null;
}
