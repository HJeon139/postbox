// One guard in front of every process-group signal (#2036). A negative pid signals a group, and the wrong number there
// is never harmless: kill(-1) reaches every process this user can signal, and kill(0) or kill(-0) this process’s own
// group. On 28 Nov 2026 a test’s kill(-1, SIGKILL) stopped every app on the person’s Mac. So every group signal in
// server/, tests/ and tools/ goes through signalGroupId, and tools/lint-security.mjs fails one that doesn’t. It’s in
// shared/, and uses only the kill it’s given, so the host’s daemon (server/remote/host/) can import it too.

/** The largest group id any system hands out: Linux stops at 2^22, macOS below 100,000, both well inside 2^31 - 1. */
export const MAX_GROUP_ID = 2 ** 31 - 1;

/**
 * Whether a value can be a child’s process-group id: an integer from 2 to MAX_GROUP_ID. Never 0 or below, and never 1,
 * whose negative is -1.
 * @param {unknown} id @returns {id is number}
 */
export const groupIdOk = (id) => Number.isInteger(id) && /** @type {number} */ (id) > 1 && /** @type {number} */ (id) <= MAX_GROUP_ID;

/**
 * Signals process group `id` through `kill`, or refuses an id that can’t be a child’s, or this process’s own pid (whose
 * group is this process’s own when it leads one, as kill(0) is), and signals nothing. `kill` has no
 * default, so a test that forgets its fake fails rather than signaling. An error from `kill` (ESRCH for a group that
 * has gone, EPERM) is the caller’s, as it was before the guard.
 * @template S  the signal’s type, as the caller’s kill takes it
 * @param {number} id @param {S} signal
 * @param {(pid: number, signal: S) => unknown} kill  process.kill, or a test’s fake
 * @returns {boolean} whether the signal was sent
 */
export function signalGroupId(id, signal, kill) {
  if (typeof kill !== 'function') throw new TypeError('signalGroupId needs the kill it signals through (#2036).');
  if (!groupIdOk(id) || id === process.pid) return false;
  kill(-id, signal);
  return true;
}
