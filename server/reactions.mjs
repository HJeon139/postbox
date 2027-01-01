// Reactions (#251) to a message, block or app. The person’s are heard by the agents answering where it is; an agent’s,
// by the agent whose message it is, either way at the next turn (server/thread-summary.mjs, reactionLines), never by
// waking anyone. A reaction’s event carries what it was, { emoji, on, at, by? }, so the record of each one is the
// store’s own.

import { REACTIONS } from '../shared/reactions.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { askedAnswer } from './asked-report.mjs';
import { answerHeld, owesAnswer, owesReport } from './ending-reaction.mjs';
import { httpError } from './helpers.mjs';

/** The act that reacts (POST …/items/<id>/act). An agent’s action ids can’t start with @, so none of theirs is this one. */
export const REACT = '@react';
const OFFERED = new Set(REACTIONS.map(([e]) => e));
/** What can be reacted to: what the person and the agents said and showed. */
const REACTABLE = new Set(['user', 'agent', 'block', 'shared']);

/** Whether a reaction is this reactor’s: the person’s has no `by`, an agent’s names its session. */
const whose = (r, by) => (r.by ?? null) === (by?.id ?? null);

/**
 * Adds a reaction to an item, or takes it back if this reactor’s is there: clicking one again removes it. Each
 * reactor has their own: the person taking back their 👍 leaves an agent’s.
 * @param {import('./store.mjs').Store} store @param {string} threadId @param {string} itemId @param {unknown} emoji
 * @param {{ id: string, handle: string } | null} [by]  the agent’s session, or null for the person
 * @returns {{ ok: true, on: boolean, reactions: { emoji: string, at: number, by?: string, handle?: string }[] }}
 */
export function toggleReaction(store, threadId, itemId, emoji, by = null) {
  if (typeof emoji !== 'string' || !OFFERED.has(emoji)) throw httpError(422, `React with one of ${[...OFFERED].join(' ')}.`);
  const it = store.pending.item(threadId, itemId);
  if (!it) throw httpError(404, 'That message doesn’t exist any more.');
  if (!REACTABLE.has(it.kind) || (it.kind === 'block' && !it.valid)) throw httpError(409, 'You can react to a message, a block or an app.');
  if (it.status === 'streaming') throw httpError(409, 'That reply is still being written. React once it’s done.');
  if (it.deletedAgent) throw httpError(409, 'That agent isn’t in this conversation any more, so it can’t hear a reaction.');
  const was = it.reactions ?? [];
  const on = !was.some((r) => r.emoji === emoji && whose(r, by));
  const at = Date.now();
  const mine = by ? { by: by.id, handle: by.handle } : {};
  const reactions = on ? [...was, { emoji, at, ...mine }] : was.filter((r) => !(r.emoji === emoji && whose(r, by)));
  store.emit('item.patch', { threadId, id: itemId, patch: { reactions }, reaction: { emoji, on, at, ...(by ? { by: by.id } : {}) } });
  return { ok: true, on, reactions };
}

/** Whose item an agent reacted to, as it’s told: without @, which is for waking an agent (#2384). @param {any} it @param {any} se */
function reactedItem(it, se) {
  if (it.sessionId === se.id) return 'your own message';
  if (it.kind === 'user') return 'the person’s message';
  return `${it.handle}’s ${it.kind === 'block' ? 'block' : 'message'}`;
}

/**
 * Whether the answer to a reaction asks the agent if it means to wake the one it reacted to (#2384). Agents reacted and then
 * wrote “I reacted to @gem’s message”, which woke gem. A reply streams straight into the room, so this answer, which comes
 * just before it, is where an agent can still be asked. It’s asked once a turn, and what it then writes is its answer: it
 * posts as written, and any @ in it wakes. @param {any} turn @param {any} it @param {any} se
 */
function asksToWake(turn, it, se) {
  if (!turn || turn.askedToWake || it.kind === 'user' || it.sessionId === se.id) return false;
  turn.askedToWake = true;
  return true;
}

/**
 * The react tool: an agent reacts to any message, block or app in its conversation and its topic and side threads, its own
 * included, by the item’s id (read_conversation gives each one’s) or a block’s id. Calling it again takes it back, unless
 * it ends the turn (`end`, ending-reaction.mjs): then one the agent made before stays.
 * @param {import('./threads.mjs').Threads} threads @param {any} se  the agent @param {{ id?: unknown, emoji?: unknown, end?: unknown }} args
 * @param {any} [turn]  the turn that made the call, or null
 * @param {{ took?: readonly any[], noteOwed?: boolean, reportAsked?: (e: any) => void, by?: import('./mcp-call-by.mjs').CallBy }} [o]
 * the entries that turn took; whether the agent owes a private note’s report (owesNoteReport); marking an answer once
 * held (asked-report.mjs); who in the turn made the call
 */
export function reactTool(threads, se, { id, emoji, end } = {}, turn = null, { took = [], noteOwed = false, reportAsked = () => {}, by = null } = {}) {
  const key = String(id ?? '').trim();
  if (!key) return { ok: false, message: 'Name the item: react { id, emoji }, with an id from read_conversation, or a block’s id.' };
  const found = threads.conversationThreads(se.threadId).flatMap((th) =>
    threads.store
      .items(th)
      .filter((i) => i.id === key || (i.kind === 'block' && i.valid && i.block?.id === key))
      .map((i) => [th, i]),
  );
  if (found.length > 1) return { ok: false, message: `More than one block is called “${key}”. React to one by its item id, from read_conversation.` };
  if (!found.length) return { ok: false, message: `There’s no item “${cutText(key, 80)}” in this conversation. read_conversation gives each item’s id.` };
  const [[threadId, it]] = found;
  try {
    const ends = end === true;
    const made = ends && (it.reactions ?? []).some((/** @type {any} */ r) => r.emoji === emoji && r.by === se.id);
    const r = made ? { on: true } : threads.toggleReaction(threadId, it.id, emoji, { id: se.id, handle: se.handle });
    const what = reactedItem(it, se);
    if (ends && owesReport(turn))
      return { ok: true, held: true, message: `You reacted ${emoji} to ${what}. You haven’t said what you did this turn, so what you write next is posted.` };
    if (ends && owesAnswer(turn, it, took)) {
      answerHeld(turn, it.id, by);
      return {
        ok: true,
        held: true,
        message: `You reacted ${emoji} to ${what}. What you write next is posted: if you’ve answered it already (a progress block isn’t an answer), or it asks nothing of you, write nothing.`,
      };
    }
    // A reaction to the person’s own message the turn took is held only for their answer, as above.
    if (ends && noteOwed && !took.some((e) => e.source === 'person' && e.itemId === it.id))
      return {
        ok: true,
        held: true,
        message: `You reacted ${emoji} to ${what}. You haven’t reported to the person since the private note on your commit, so what you write next is posted: report the final commit and who checked it, naming them without @.`,
      };
    const asked = ends ? askedAnswer(turn, it, took, by) : undefined;
    if (asked) {
      reportAsked(asked);
      return {
        ok: true,
        held: true,
        message: `You reacted ${emoji} to ${what}. If the person is still owed a report on what you asked ${it.handle} for, write it now: it will be posted. If not, react again with end: true and write nothing.`,
      };
    }
    if (ends) return { ok: true, ends, message: `You reacted ${emoji} to ${what}. Your turn ends here: what you write now isn’t posted.` };
    if (r.on && asksToWake(turn, it, se))
      return {
        ok: true,
        message: `You reacted ${emoji} to ${what}. Before you write a reply: do you mean to wake ${it.handle}? @${it.handle} in it does. If you don’t, write ${it.handle}, without the @.`,
      };
    return { ok: true, message: r.on ? `You reacted ${emoji} to ${what}.` : `You took back your ${emoji} on ${what}.` };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}
