// What a room waits on the person for, read from the leaves the store already keeps (designs/architecture/stand-in.md,
// “When a room is stuck on the person”): each agent’s need, the room’s newest item, and the person’s newest word, found
// at most STAND_IN_LOOKBACK items back. So a look is O(agents) plus a constant, never the room’s history.

import { agentState } from '../shared/agent-state.mjs';
import { markedItemsOf } from '../shared/marked-items.mjs';
import { waitsOnPerson } from '../shared/review-states.mjs';
import { roomLine, wakeOf } from '../shared/room-line.mjs';

/** How far back from a thread’s end the person’s newest word is looked for. */
export const STAND_IN_LOOKBACK = 500;

/** The card types the stand-in may answer: never a confirm, which stands before something destructive or costly. */
export const CARDS = new Set(['choice', 'form']);

/**
 * @typedef {{ kind: 'card' | 'review' | 'question' | 'failed' | 'stop' | 'end', threadId: string, item: any, se: any, since: number,
 *   wakesIn?: number }} Wait  wakesIn: for a stop or a quiet end, the minutes until its agent’s next scheduled wake
 * @typedef {{ at: number }} Word  when the person last wrote or answered; what they said is the model’s to judge
 *   (stand-in-prompt.mjs)
 */

/** Whether an item is the person’s own word: a message they didn’t take back, or an answer that isn’t the stand-in’s. @param {any} it */
export const isPersons = (it) => !it?.removed && (it?.kind === 'user' || (it?.kind === 'voice' && !it.standIn));

/** When the person last wrote or answered in a thread, at most STAND_IN_LOOKBACK items back, or 0. @param {any[]} items @returns {Word} */
export function newestWord(items) {
  for (let i = items.length - 1, n = 0; i >= 0 && n < STAND_IN_LOOKBACK; i--, n++) {
    if (isPersons(items[i])) return { at: items[i].at ?? 0 };
  }
  return { at: 0 };
}

/** When the person last wrote or answered across a conversation and its threads. @param {{ items: any[] }[]} lists @returns {Word} */
export const wordOf = (lists) => ({ at: Math.max(0, ...lists.map((l) => newestWord(l.items).at)) });

/** Whether the person stopped this agent and it hasn’t run since. @param {any} se */
export const stoppedByPerson = (se) => Boolean(se?.stoppedAt) && se.stoppedAt >= (se.finishedAt ?? 0);

/** An agent’s state, where it waits on the person: for a card, a review or a question, or after a failed turn. */
const ON_PERSON = new Set(['you', 'failed']);

/**
 * The waits on the person in one conversation, oldest first: each agent’s need it may answer, then, when no other agent
 * runs or waits on something besides the person, a stop (open progress steps) or a quiet end (an agent’s reply after the
 * person’s last word). An agent that waits on the person, for a need the stand-in may take or one only the person
 * answers, or on its own scheduled wake, doesn’t keep the others’ stop or quiet end from it: in the burndown-2 room on
 * 23–24 December 2026 one failed turn did, for 5.5 hours.
 * @param {any} rt @param {{ sessions: any[], lists: { threadId: string, items: any[] }[], word: () => Word }} room  word: the person’s newest, read
 *   only for a quiet end that has passed the hour @param {number} now @param {number} after  the hour
 * @returns {Wait[]}
 */
export function waitsIn(rt, { sessions, lists, word }, now, after) {
  /** @type {Wait[]} */
  const out = [];
  const find = (/** @type {string | undefined} */ threadId, /** @type {string} */ itemId) => {
    const l = lists.find((x) => x.threadId === threadId) ?? null;
    return l ? { threadId: l.threadId, item: rt.store.pending.item(l.threadId, itemId) } : null;
  };
  const free = [];
  for (const se of sessions) {
    const need = se.needs;
    if (!need || !ON_PERSON.has(agentState(se, now).state)) {
      free.push(se);
      continue;
    }
    const at = find(need.threadId ?? se.threadId, need.itemId);
    if (!at?.item) continue;
    // An agent that replied since its turn failed went on working: the room no longer waits on that failure, and its
    // reply may be the room’s quiet end. In burndown-2 on 24 December 2026 a scheduled wake’s turn ran well after one,
    // and the session still read failed.
    if (need.kind === 'failed' && repliedSince(lists, se.id, at.item.at ?? 0)) {
      free.push({ ...se, state: 'idle', needs: null });
      continue;
    }
    const since = se.needsAt?.itemId === need.itemId ? se.needsAt.at : (at.item.at ?? 0);
    const kind = kindOf(need.kind, at.item);
    if (kind) out.push({ kind, threadId: at.threadId, item: at.item, se, since });
  }
  out.sort((a, b) => a.since - b.since);
  const idle = idleWait(rt, { free, lists, word }, now, after);
  return idle ? [...out, idle] : out;
}

/**
 * The stop or quiet end of the agents that don’t wait on the person, or null while one of them runs or waits on its
 * background work, its quota, a retry or a paused run clock. A scheduled wake keeps nothing: an agent polling on a timer
 * would keep the room “waiting” for good, so the wait says when it wakes, for the model to judge.
 * @param {any} rt @param {{ free: any[], lists: { threadId: string, items: any[] }[], word: () => Word }} room @param {number} now @param {number} after
 * @returns {Wait | null}
 */
function idleWait(rt, { free, lists, word }, now, after) {
  // A scheduled wake’s line is dated when it wakes, ahead of now, so it says nothing of when the room went quiet.
  const lastAt = Math.max(0, ...lists.map((l) => l.items.findLast((it) => it?.variant !== 'schedule')?.at ?? 0)) || null;
  if (roomLine({ sessions: free, clocks: rt.store.state.clocks, lastAt, now }).kind !== 'quiet') return null;
  const quietSince = Math.max(lastAt ?? 0, ...free.map((se) => se.finishedAt ?? 0));
  const owner = (/** @type {any} */ it) => free.find((se) => se.id === it.sessionId) ?? null;
  const wakesIn = (/** @type {any} */ se) => {
    const wake = wakeOf(rt.store.pending.schedules(), se.id);
    return wake ? { wakesIn: Math.max(0, Math.round((wake.at - now) / 60_000)) } : {};
  };
  for (const l of lists)
    for (const it of markedItemsOf(l.items, 'progress')) {
      const se = owner(it);
      if (se) return { kind: 'stop', threadId: l.threadId, item: it, se, since: quietSince, ...wakesIn(se) };
    }
  // The newest reply, past Postbox’s own lines after it.
  const replies = lists.map((l) => ({ threadId: l.threadId, item: l.items.findLast((it) => it?.kind !== 'system') }));
  const last = replies.sort((a, b) => (b.item?.at ?? 0) - (a.item?.at ?? 0))[0];
  const se = last?.item?.kind === 'agent' ? owner(last.item) : null;
  if (se && now - quietSince >= after && word().at && word().at < (last.item.at ?? 0))
    return { kind: 'end', threadId: last.threadId, item: last.item, se, since: quietSince, ...wakesIn(se) };
  return null;
}

/**
 * Whether an agent is flagged failed for a turn it has since replied after: it went on working, and only that flag, which
 * takes nothing but the person’s own action, keeps it from waking (entry-starts.mjs). @param {any} rt @param {any} se
 */
export function movedPast(rt, se) {
  const need = se?.needs;
  if (se?.state !== 'failed' || need?.kind !== 'failed') return false;
  const threadId = need.threadId ?? se.threadId;
  const it = rt.store.pending.item(threadId, need.itemId);
  return Boolean(it) && repliedSince([{ items: rt.store.pending.items(threadId) }], se.id, it.at ?? 0);
}

/**
 * Whether an agent replied after a time, found at most STAND_IN_LOOKBACK items back in each thread.
 * @param {{ items: any[] }[]} lists @param {string} sessionId @param {number} at
 */
function repliedSince(lists, sessionId, at) {
  for (const { items } of lists)
    for (let i = items.length - 1, n = 0; i >= 0 && n < STAND_IN_LOOKBACK && (items[i]?.at ?? 0) > at; i--, n++)
      if (items[i]?.kind === 'agent' && items[i].sessionId === sessionId) return true;
  return false;
}

/** The wait a need is, for the stand-in: only a card it may answer, a review, a question, or a failed turn. @param {string} need @param {any} it */
function kindOf(need, it) {
  if (need === 'mention') return 'question';
  // A turn its Retry can’t send again (askedAgain, turn-marks.mjs) is left before paying for an ask.
  if (need === 'failed') return it.kind === 'agent' && it.status === 'failed' && !it.asked?.cli && !it.asked?.lost ? 'failed' : null;
  if ((need !== 'block' && need !== 'review') || it.kind !== 'block' || !it.valid || it.question) return null;
  // An app review takes a comment only on a part of the app, which the stand-in can’t name yet, so it isn’t asked.
  if (it.block?.type === 'review') return waitsOnPerson(it) && it.block.format !== 'app' ? 'review' : null;
  return need === 'block' && !it.answered && CARDS.has(it.block?.type) ? 'card' : null;
}
