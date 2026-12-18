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
      if (!rt.closing) rt.delivery.wake(sessionId);
    },
    Math.max(0, at + stall - Date.now()),
  );
  timer.unref?.();
  rt.watchdogs.add(timer); // cleared as Postbox closes (runtime-close.mjs)
}

/** Arms a wake for every part that waits in an inbox, as Postbox starts. @param {any} rt */
export function rearmStalls(rt) {
  for (const se of Object.values(rt.store.state.sessions ?? {}))
    for (const e of rt.delivery.waiting(/** @type {any} */ (se).id))
      if (e.source === 'answer' && isEarlyPart(e.message?.event?.values)) armStall(rt, /** @type {any} */ (se).id, e.at);
}
