// What a quota cut off goes again by itself once the quota is back (#2344). A refused turn’s work stays with its failed
// reply, and nobody may be there to press Retry: in a room that ran while the person was away, it stayed undone. So each
// refused reply is kept on its session (`quotaCut`), and goes again through the person’s own Retry, oldest first, at the
// reset, or when a turn on that quota ends well, whichever is first. Each is kept, unlike a provider’s failure
// (turn-transient.mjs), since a message the person sends meanwhile is refused too, and neither may be lost.
//
// All of it goes back to the agent’s inbox before any of it starts, so one turn takes what waits in a thread together, as
// messages that arrive together. A later one may call off an earlier: nobody is there to stop an agent told only to deploy.
//
// What decides is the reply itself: one that’s retried or dismissed by then is left alone. So a restart loses nothing.

import { quotaOut } from '../shared/agent-state.mjs';
import { TURN_INPUT } from '../shared/limits.mjs';
import { partEnd } from '../shared/text-parts.mjs';
import { recheckChild } from './child-recheck.mjs';
import { alone } from './entry-groups.mjs';
import { whenWritable } from './store-wait.mjs';
import { retryNeedsPerson, startedLabels } from './turn-transient.mjs';

/** @typedef {{ threadId: string, itemId: string, started?: string[] }} Cut */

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
  rt.sessions.update(turn.sessionId, (/** @type {any} */ se) => ({ quotaCut: [...cutOffOf(rt, se), cut] }));
}

/** The most of a newer message’s words the first turn quotes. */
const QUOTED = 600;

/**
 * What the first turn won’t have: newer messages from the person, or from the sender of what it takes, which the agent was
 * given once before and which wait for a turn of their own, as in another thread. In their words, since one may call off what it’s about to do.
 * Those it was never given are named without them (newer-waiting.mjs), as the person may still take one back.
 * @param {any} rt @param {string} sessionId @returns {string[]}
 */
function newerLeft(rt, sessionId) {
  const waiting = rt.delivery.waiting(sessionId).filter((/** @type {any} */ e) => e.source !== 'notice');
  const [lead] = waiting;
  if (!lead) return [];
  let room = TURN_INPUT.entries;
  let more = !alone(lead);
  const left = waiting.filter((/** @type {any} */ e) => {
    if (e === lead) return false;
    if (e.threadId !== lead.threadId) return true;
    room -= rt.delivery.sizeOf(e);
    more &&= !alone(e) && room > 0;
    return !more;
  });
  return left
    .filter((/** @type {any} */ e) => e.resend && (e.from === 'you' || (e.from && e.from === lead.from)))
    .map((/** @type {any} */ e) => {
      const text = String(rt.store.pending.item(e.threadId, e.itemId)?.text ?? e.text ?? '');
      const thread = e.threadId === lead.threadId ? '' : ` in “${rt.store.pending.thread(e.threadId)?.title ?? 'another thread'}”`;
      return `-${thread} ${JSON.stringify(text.length > QUOTED ? `${text.slice(0, partEnd(text, QUOTED))}…` : text)}`;
    });
}

/**
 * What the agent is told with it. @param {Cut[]} sent  what went back to its inbox, oldest first @param {string[]} newer  newerLeft’s
 */
function words(sent, newer) {
  const started = [...new Set(sent.flatMap((c) => c.started ?? []))];
  return [
    'Your quota ran out before you finished this, and it’s back, so Postbox sent it again. If you’ve finished any of it since, say so and don’t do it again.',
    ...(sent.length > 1 ? ['Where a later one changes an earlier one, follow the later.'] : []),
    ...(started.length ? [`You had started: ${started.join('; ')}. Check what those calls changed or sent before you repeat any of them.`] : []),
    ...(newer.length ? [`There are newer messages, each with a turn of its own after this one. Read them before you act:\n${newer.join('\n')}`] : []),
  ].join(' ');
}

/** Sends one refused reply again. Whether it went: not one the person retried first, nor one that can’t, which needs them. @param {any} rt @param {string} sessionId @param {Cut} cut */
async function sendAgain(rt, sessionId, { threadId, itemId }) {
  const waits = () => cutOffOf(rt, rt.store.pending.session(sessionId)).some((c) => c.itemId === itemId);
  if (!waits()) return false;
  try {
    await rt.turnService.retry(threadId, itemId);
    return true;
  } catch (e) {
    if (waits()) retryNeedsPerson(rt, sessionId, threadId, itemId, e);
    return false;
  }
}

/**
 * An agent’s quota may be back: what it cut off goes again, then what else waits for it. Nothing while it’s still out.
 * @param {any} rt @param {string} sessionId
 */
export async function goAgain(rt, sessionId) {
  const se = rt.store.pending.session(sessionId);
  const { delivery } = rt;
  if (!se || se.retiredFork || rt.closing || quotaOut(se) || delivery.after.gathering.has(sessionId)) return;
  // Nothing can be sent while Postbox can’t save: it goes once it can.
  if (!rt.store.writable) return void whenWritable(rt, () => goAgain(rt, sessionId));
  const cuts = cutOffOf(rt, se);
  // A turn that took no entries starts as it’s sent again, so it goes after the others have said what they say.
  const took = new Set(delivery.inbox(sessionId).map((/** @type {any} */ e) => e.takenBy));
  const first = cuts.filter((c) => took.has(rt.store.pending.item(c.threadId, c.itemId)?.turnId));
  /** @type {Cut[]} */
  const sent = [];
  delivery.after.gathering.add(sessionId);
  try {
    for (const cut of first) if (await sendAgain(rt, sessionId, cut)) sent.push(cut);
    if (sent.length) rt.sessions.tell(sessionId, words(sent, newerLeft(rt, sessionId)));
  } finally {
    delivery.after.gathering.delete(sessionId);
  }
  delivery.wake(sessionId);
  for (const cut of cuts) if (!first.includes(cut)) await sendAgain(rt, sessionId, cut);
  // Those that didn’t go need the person now, so none is tried again by itself.
  const tried = new Set(cuts.map((c) => c.itemId));
  const left = (/** @type {any} */ now) => (now.quotaCut ?? []).filter((/** @type {Cut} */ c) => !tried.has(c.itemId));
  if (cuts.length && rt.store.pending.session(sessionId))
    rt.sessions.update(sessionId, (/** @type {any} */ now) => ({ quotaCut: left(now).length ? left(now) : null }));
  // Its quota held it, whether or not anything went again: a child that failed meanwhile closes now (#2548).
  recheckChild(rt, sessionId);
}
