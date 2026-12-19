// The wake of an agent whose review send stopped partway (#2217; the owner, 17 December 2026): its held parts go as they
// stand once no part has come for STALL_MS (review-parts.mjs), so its agent is woken then, though nothing else comes.
// A wake is armed as each part waits, and again for every waiting part as Postbox starts, since a timer outlives no
// restart. A wake that finds a part come since on its review ends there, since the newer part armed its own.

import { isEarlyPart, STALL_MS } from '../shared/review-parts.mjs';

/**
 * Wakes an agent when a part that just waited would stall. A part’s wake is the one its send’s newest part armed: a wake
 * that finds a newer part on its review ends, since that part armed its own, so a send that stops wakes its agent once.
 * Node’s timers can fire up to 1 ms before Date.now() reaches the time they were set for; one that finds its send not yet
 * stalled arms again for when it is, or the wake would find the send still held and be lost.
 * @param {any} rt @param {string} sessionId @param {string} itemId  the review the part was sent on
 * @param {number} at  when the part came, its inbox entry’s own time
 */
export function armStall(rt, sessionId, itemId, at) {
  const stall = rt.delivery.stallMs ?? STALL_MS;
  const timer = setTimeout(
    () => {
      rt.watchdogs.delete(timer);
      if (rt.closing) return;
      // Two parts that came in the same millisecond both keep their wake: the second finds nothing left to start.
      if (newestPart(rt, sessionId, itemId) !== at) return;
      if (at + stall > Date.now()) return armStall(rt, sessionId, itemId, at);
      rt.delivery.wake(sessionId);
    },
    Math.max(0, at + stall - Date.now()),
  );
  timer.unref?.();
  rt.watchdogs.add(timer); // cleared as Postbox closes (runtime-close.mjs)
}

/**
 * When a review’s newest waiting part came, as `stalled` in review-parts.mjs counts it, or null with none waiting there.
 * @param {any} rt @param {string} sessionId @param {string} itemId @returns {number | null}
 */
export function newestPart(rt, sessionId, itemId) {
  /** @type {number | null} */
  let newest = null;
  for (const e of rt.delivery.waiting(sessionId)) if (e.itemId === itemId && isPart(e)) newest = Math.max(newest ?? 0, e.at ?? 0);
  return newest;
}

/** Whether an inbox entry is the person’s answer that’s a part before its send’s last. @param {any} e */
const isPart = (e) => e.source === 'answer' && isEarlyPart(e.message?.event?.values);

/** Arms a wake for every part that waits in an inbox, as Postbox starts. @param {any} rt */
export function rearmStalls(rt) {
  for (const se of Object.values(rt.store.state.sessions ?? {}))
    for (const e of rt.delivery.waiting(/** @type {any} */ (se).id)) if (isPart(e)) armStall(rt, /** @type {any} */ (se).id, e.itemId, e.at);
}
