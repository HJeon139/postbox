// The wake of an agent whose review send stopped partway (#2217; the owner, 17 December 2026): its held parts go as they
// stand once no part has come for STALL_MS (review-parts.mjs), so its agent is woken then, though nothing else comes.
// A wake is armed as each part waits, and again for every waiting part as Postbox starts, since a timer outlives no
// restart. A wake that finds a part come since finds the parts still held, and the newer part armed its own.

import { isEarlyPart, STALL_MS } from '../shared/review-parts.mjs';

/** Wakes an agent when a part that just waited would stall. @param {any} rt @param {string} sessionId @param {number} [at]  when it came */
export function armStall(rt, sessionId, at = Date.now()) {
  const stall = rt.delivery.stallMs ?? STALL_MS;
  const timer = setTimeout(
    () => {
      rt.watchdogs.delete(timer);
      if (rt.closing) return;
      // A part's own time can be a moment after this one's, so the timer can come early. Then the send isn't stalled yet,
      // and a wake would find it still held and arm nothing: it waits for when it is.
      const due = dueAt(rt, sessionId, stall);
      if (due !== null && due > Date.now()) return armStall(rt, sessionId, due - stall);
      rt.delivery.wake(sessionId);
    },
    Math.max(0, at + stall - Date.now()),
  );
  timer.unref?.();
  rt.watchdogs.add(timer); // cleared as Postbox closes (runtime-close.mjs)
}

/**
 * When the first of an inbox's held sends stalls: its newest part's time plus the stall, as `stalled` in
 * shared/review-parts.mjs counts it. Null with no part waiting. @param {any} rt @param {string} sessionId @param {number} stall
 */
function dueAt(rt, sessionId, stall) {
  /** @type {Map<string, number>} */
  const newest = new Map();
  for (const e of rt.delivery.waiting(sessionId))
    if (e.source === 'answer' && isEarlyPart(e.message?.event?.values)) newest.set(e.itemId, Math.max(newest.get(e.itemId) ?? 0, e.at ?? 0));
  return newest.size ? Math.min(...newest.values()) + stall : null;
}

/** Arms a wake for every part that waits in an inbox, as Postbox starts. @param {any} rt */
export function rearmStalls(rt) {
  for (const se of Object.values(rt.store.state.sessions ?? {}))
    for (const e of rt.delivery.waiting(/** @type {any} */ (se).id))
      if (e.source === 'answer' && isEarlyPart(e.message?.event?.values)) armStall(rt, /** @type {any} */ (se).id, e.at);
}
