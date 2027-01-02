// Stopping a CLI Postbox asked something and no longer waits on: a `--version` probe or a model listing that ran
// out of time, or a listing that has answered. SIGTERM first, then SIGKILL if it hasn’t closed after a short grace,
// as Stop does for a turn (server/adapters/process-group.mjs), so a CLI that traps SIGTERM isn’t left running.
// Here, so a host’s daemon can stop its own listings the same way (install-bundle.mjs).

/** How long a probe has to close after SIGTERM before it gets SIGKILL. */
export const PROBE_GRACE_MS = 2000;

/**
 * Stops the child: SIGTERM now, SIGKILL after graceMs unless it closed first. A child that already ended is left be.
 * Resolves once it has closed or been sent SIGKILL, for a caller whose process exits soon after.
 * @param {{ kill: (signal?: NodeJS.Signals) => unknown, once: (event: 'close', fn: () => void) => unknown,
 *   exitCode?: number | null, signalCode?: string | null }} child
 * @param {number} [graceMs] @returns {Promise<void>}
 */
export function probeStopped(child, graceMs = PROBE_GRACE_MS) {
  if (child.exitCode != null || child.signalCode != null) return Promise.resolve();
  let closed = false;
  let resolve = () => {};
  /** @type {Promise<void>} */
  const gone = new Promise((r) => {
    resolve = r;
  });
  child.once('close', () => {
    closed = true;
    resolve();
  });
  try {
    child.kill('SIGTERM');
  } catch {
    return Promise.resolve(); // Already gone: nothing to stop.
  }
  const timer = setTimeout(() => {
    if (closed) return;
    try {
      child.kill('SIGKILL');
    } catch {} // It ended between the check and the kill.
    resolve();
  }, graceMs);
  timer.unref?.();
  return gone;
}

/** probeStopped, for a caller that waits for nothing. @param {Parameters<typeof probeStopped>} how */
export const stopProbe = (...how) => void probeStopped(...how);
