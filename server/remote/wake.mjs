// Noticing that this computer woke from sleep (#120): Postbox reconnects to its hosts on its own when the laptop
// wakes (designs/architecture/remote-hosts.md, “Open questions”). Node has no wake event, and its timers stand still
// while the machine sleeps, so a timer checks the wall clock every WAKE_CHECK_MS, and a gap over WAKE_GAP_MS means the
// machine slept, or the clock was set forward, where an early reconnect is harmless.

/** How often the wall clock is checked. */
export const WAKE_CHECK_MS = 30_000;
/** A gap between checks over this means the machine slept: four checks missed, well past a busy event loop’s delay. */
export const WAKE_GAP_MS = 2 * 60_000;

/**
 * Calls onWake(sleptMs) each time the machine wakes, until the returned stop() is called.
 * @param {(sleptMs: number) => void} onWake
 * @param {{ every?: number, gap?: number, now?: () => number, setInterval?: (fn: () => void, ms: number) => any,
 *           clearInterval?: (t: any) => void }} [o]  the clock and timers, for tests
 * @returns {() => void}
 */
export function watchWake(
  onWake,
  { every = WAKE_CHECK_MS, gap = WAKE_GAP_MS, now = Date.now, setInterval: start = setInterval, clearInterval: stop = clearInterval } = {},
) {
  let last = now();
  const timer = start(() => {
    const at = now();
    const slept = at - last;
    last = at;
    if (slept <= gap) return;
    try {
      onWake(slept);
    } catch (e) {
      console.error(`Postbox noticed this computer woke, but reconnecting to hosts failed: ${e?.message ?? e}`);
    }
  }, every);
  // It mustn’t keep Postbox running on its own.
  timer?.unref?.();
  return () => stop(timer);
}
