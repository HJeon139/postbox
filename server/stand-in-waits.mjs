// What a room waits on the person for, read from the leaves the store already keeps (designs/architecture/stand-in.md,
// “When a room is stuck on the person”): each agent’s need, the room’s newest item, and the person’s newest word, found
// at most STAND_IN_LOOKBACK items back. So a look is O(agents) plus a constant, never the room’s history.

import { markedItemsOf } from '../shared/marked-items.mjs';
import { waitsOnPerson } from '../shared/review-states.mjs';
import { roomLine } from '../shared/room-line.mjs';

/** How far back from a thread’s end the person’s newest word is looked for. */
export const STAND_IN_LOOKBACK = 500;

/** The card types the stand-in may answer: never a confirm, which stands before something destructive or costly. */
const CARDS = new Set(['choice', 'form']);

/**
 * @typedef {{ kind: 'card' | 'review' | 'question' | 'stop' | 'end', threadId: string, item: any, se: any, since: number }} Wait
 * @typedef {{ at: number, text: string | null }} Word  the person’s newest message or answer, and a message’s words
 */

/** Whether an item is the person’s own word: a message they didn’t take back, or an answer that isn’t the stand-in’s. @param {any} it */
export const isPersons = (it) => !it?.removed && (it?.kind === 'user' || (it?.kind === 'voice' && !it.standIn));

/**
 * The person’s newest word in a thread, at most STAND_IN_LOOKBACK items back, and their newest message’s words.
 * @param {any[]} items @returns {Word}
 */
export function newestWord(items) {
  /** @type {Word} */
  const word = { at: 0, text: null };
  for (let i = items.length - 1, n = 0; i >= 0 && n < STAND_IN_LOOKBACK; i--, n++) {
    const it = items[i];
    if (!isPersons(it)) continue;
    if (!word.at) word.at = it.at ?? 0;
    if (it.kind === 'user') return { at: word.at, text: String(it.text ?? '') };
  }
  return word;
}

/** The person’s newest word across a conversation and its threads. @param {{ items: any[] }[]} lists @returns {Word} */
export function wordOf(lists) {
  const words = lists.map((l) => newestWord(l.items));
  const at = Math.max(0, ...words.map((w) => w.at));
  const said = words.filter((w) => w.text !== null).sort((a, b) => b.at - a.at)[0];
  return { at, text: said?.text ?? null };
}

/** Whether the person stopped this agent and it hasn’t run since. @param {any} se */
export const stoppedByPerson = (se) => Boolean(se?.stoppedAt) && se.stoppedAt >= (se.finishedAt ?? 0);

/**
 * The waits on the person in one conversation, oldest first: each agent’s need it may answer, and, when nothing needs
 * the person, runs or waits, a stop (open progress steps) or a quiet end (an agent’s reply after the person’s last word).
 * @param {any} rt @param {{ sessions: any[], lists: { threadId: string, items: any[] }[], word: () => Word }} room  word: the person’s newest, read
 *   only for a quiet end @param {number} now
 * @returns {Wait[]}
 */
export function waitsIn(rt, { sessions, lists, word }, now) {
  /** @type {Wait[]} */
  const out = [];
  const find = (/** @type {string | undefined} */ threadId, /** @type {string} */ itemId) => {
    const l = lists.find((x) => x.threadId === threadId) ?? null;
    return l ? { threadId: l.threadId, item: rt.store.pending.item(l.threadId, itemId) } : null;
  };
  for (const se of sessions) {
    const need = se.needs;
    if (!need || se.state !== 'needs') continue;
    const at = find(need.threadId ?? se.threadId, need.itemId);
    if (!at?.item) continue;
    const since = se.needsAt?.itemId === need.itemId ? se.needsAt.at : (at.item.at ?? 0);
    const kind = kindOf(need.kind, at.item);
    if (kind) out.push({ kind, threadId: at.threadId, item: at.item, se, since });
  }
  if (out.length) return out.sort((a, b) => a.since - b.since);
  const lastAt = Math.max(0, ...lists.map((l) => l.items.at(-1)?.at ?? 0)) || null;
  const line = roomLine({ sessions, schedules: rt.store.pending.schedules(), clocks: rt.store.state.clocks, lastAt, now });
  if (line.kind !== 'quiet') return out;
  const quietSince = Math.max(lastAt ?? 0, ...sessions.map((se) => se.finishedAt ?? 0));
  const owner = (/** @type {any} */ it) => sessions.find((se) => se.id === it.sessionId) ?? null;
  for (const l of lists)
    for (const it of markedItemsOf(l.items, 'progress'))
      if (owner(it)) out.push({ kind: 'stop', threadId: l.threadId, item: it, se: owner(it), since: quietSince });
  if (out.length) return out.slice(0, 1);
  const last = lists.map((l) => ({ threadId: l.threadId, item: l.items.at(-1) })).sort((a, b) => (b.item?.at ?? 0) - (a.item?.at ?? 0))[0];
  const se = last?.item?.kind === 'agent' ? owner(last.item) : null;
  if (se && word().at && word().at < (last.item.at ?? 0)) out.push({ kind: 'end', threadId: last.threadId, item: last.item, se, since: quietSince });
  return out;
}

/** The wait a need is, for the stand-in: only a card it may answer, a review, or a question. @param {string} need @param {any} it */
function kindOf(need, it) {
  if (need === 'mention') return 'question';
  if ((need !== 'block' && need !== 'review') || it.kind !== 'block' || !it.valid || it.question) return null;
  if (it.block?.type === 'review') return waitsOnPerson(it) ? 'review' : null;
  return need === 'block' && !it.answered && CARDS.has(it.block?.type) ? 'card' : null;
}
