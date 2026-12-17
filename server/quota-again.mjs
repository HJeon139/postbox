// What a quota cut off goes again by itself once the quota is back (#2344). A refused turn’s work stays with its failed
// reply, and nobody may be there to press Retry: in a room that ran while the person was away, it stayed undone. So each
// refused reply is kept on its session (`quotaCut`), and goes again through the person’s own Retry, oldest first, at the
// reset, or when a turn on that quota ends well, whichever is first. Each is kept, unlike a provider’s failure
// (turn-transient.mjs), since a message the person sends meanwhile is refused too, and neither may be lost.
//
// What decides is the reply itself: one that’s retried or dismissed by then is left alone. So a restart loses nothing.

import { quotaOut } from '../shared/agent-state.mjs';
import { whenWritable } from './store-wait.mjs';
import { retryNeedsPerson, startedLabels } from './turn-transient.mjs';

/** @typedef {{ threadId: string, itemId: string, started?: string[] }} Cut */

/** How many refused replies one agent keeps: only the person’s own messages start a turn while its quota is out. */
const MAX_CUT = 20;

/** The refused replies that still wait to go again, oldest first. @param {any} rt @param {any} se @returns {Cut[]} */
export const cutOffOf = (rt, se) =>
  (se?.quotaCut ?? []).filter((/** @type {Cut} */ { threadId, itemId }) => {
    const it = rt.store.pending.item(threadId, itemId);
    return it?.status === 'failed' && !it.dismissed;
  });

/** A turn was refused for quota: its reply waits to go again. Not one its CLI started itself, which was asked nothing. @param {any} rt @param {any} turn @param {string} itemId */
export function keepCut(rt, turn, itemId) {
  if (turn.kind === 'cli') return;
  const started = startedLabels(turn);
  const cut = { threadId: turn.threadId, itemId, ...(started.length ? { started } : {}) };
  rt.sessions.update(turn.sessionId, (/** @type {any} */ se) => ({ quotaCut: [...cutOffOf(rt, se), cut].slice(-MAX_CUT) }));
}

/** What the agent is told with it. @param {Cut} cut */
const words = ({ started = [] }) =>
  `Your quota ran out before you finished this, and it’s back, so Postbox sent it again. If you’ve finished it since, say so and don’t do it again.${started.length ? ` You had started: ${started.join('; ')}. Check what those calls changed or sent before you repeat any of them.` : ''}`;

/**
 * An agent’s quota may be back: what it cut off goes again, then what else waits for it. Nothing while it’s still out.
 * @param {any} rt @param {string} sessionId
 */
export async function goAgain(rt, sessionId) {
  const se = rt.store.pending.session(sessionId);
  if (!se || se.retiredFork || rt.closing || quotaOut(se)) return;
  // Nothing can be sent while Postbox can’t save: it goes once it can.
  if (!rt.store.writable) return void whenWritable(rt, () => goAgain(rt, sessionId));
  const cuts = cutOffOf(rt, se);
  if (!cuts.length) return rt.delivery.wake(sessionId);
  for (const cut of cuts) {
    const { threadId, itemId } = cut;
    const waits = () => cutOffOf(rt, rt.store.pending.session(sessionId)).some((c) => c.itemId === itemId);
    if (!waits()) continue;
    try {
      await rt.turnService.retry(threadId, itemId, () => rt.sessions.tell(sessionId, words(cut)));
    } catch (e) {
      // The person’s own Retry came first, or nothing can start it: then it needs them, as any failed turn does.
      if (waits()) retryNeedsPerson(rt, sessionId, threadId, itemId, e);
    }
  }
  // Those that didn’t go need the person now, so none is tried again by itself.
  const tried = new Set(cuts.map((c) => c.itemId));
  const left = (/** @type {any} */ now) => (now.quotaCut ?? []).filter((/** @type {Cut} */ c) => !tried.has(c.itemId));
  if (rt.store.pending.session(sessionId)) rt.sessions.update(sessionId, (/** @type {any} */ now) => ({ quotaCut: left(now).length ? left(now) : null }));
}
