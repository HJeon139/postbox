// The person’s Edit, Remove and Send now on a message waiting for an agent (#228, #374): an entry in that agent’s inbox,
// an agent’s since mentions became entries, and the person’s own since it is one when it’s sent (#1404;
// designs/rooms-at-scale.md, “Delivery”). The page lists them in the agent’s queue, and the queue’s routes reach here for
// an entry’s id: only one waiting in the inbox of a session of the route’s own conversation. Functions take the Runtime
// first, as waiting code does until Turns is a service.

import { isRequired } from '../shared/review-states.mjs';
import { namesAll, parseMentions } from '../shared/text.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { waitsForFile } from './arriving-uploads.mjs';
import { clip, httpError } from './helpers.mjs';
import { stopForSendNow } from './message-queue.mjs';
import { checkAsks } from './review-turns.mjs';
import { refuseWhileHeld } from './run-clock-held.mjs';
import { newId } from './store.mjs';
import { messageOf, retryMarks, withNotices } from './turns.mjs';

/**
 * Edit: the person’s message is their item, posted when it was sent, so an edit changes it while it still waits for
 * every agent it went to; once one has it, it’s that agent’s to read as it was (#1404). An agent’s message isn’t the
 * person’s to edit, as a queued wake wasn’t.
 * @param {any} rt @param {string} threadId @param {string} entryId @param {string} text
 */
export function editEntry(rt, threadId, entryId, text) {
  const se = holderOf(rt, threadId, entryId);
  const e = rt.delivery.waiting(se.id).find((/** @type {any} */ x) => x.id === entryId);
  if (e.source !== 'person') throw httpError(409, 'An agent’s message can’t be edited. Remove it instead.');
  // One kept with its own text, held when Postbox shut down, has no item to change (turn-stop.mjs).
  if (!e.itemId) throw httpError(409, 'This message can’t be edited; it goes as it is.');
  // A failed entry was handed to its agent too (#466).
  const given = rt.delivery.entriesFrom(e.itemId).find((/** @type {any} */ x) => GIVEN.has(x.state));
  if (given) {
    const who = rt.store.pending.session(given.sessionId)?.handle;
    throw httpError(409, `${who ? `@${who}` : 'An agent'} already has this message, so it can’t be edited. Send a new one instead.`);
  }
  const said = cutText(String(text ?? ''), 50000);
  if (!said.trim()) throw httpError(400, 'Write the message, or remove it instead.');
  // It goes only to the agents still waiting for it, so an edit can’t name another, one it was removed for included: it
  // wouldn’t reach it.
  const waiting = rt.delivery.entriesFrom(e.itemId).filter((/** @type {any} */ x) => x.state === 'waiting');
  const to = new Set(waiting.map((/** @type {any} */ x) => String(rt.store.pending.session(x.sessionId)?.handle ?? '').toLowerCase()));
  // @all is those still waiting, when the message was sent with it; added now, it would say the room and reach them alone.
  const all = namesAll(said, rt.personas.handles());
  const sentToAll = rt.store.pending.item(e.threadId, e.itemId)?.toAll === true;
  const names = all ? [...new Set([...named(rt, said), ...to])] : named(rt, said);
  if ((all && !sentToAll) || names.some((h) => !to.has(h))) throw httpError(409, 'Remove it and send a new message to change who it’s for.');
  if (names.length) leaveOut(rt, e.itemId, names);
  rt.threads.patchItem(e.threadId, e.itemId, { text: said, ...(sentToAll ? { toAll: all || !names.length } : {}) });
}

/**
 * An edit that names fewer of the agents the message went to: each left out won’t get it, as when the person removes it
 * for that agent (#1418’s review). One that names no one leaves it with them all, since a message without an @-mention
 * goes to someone all the same, so an edit never leaves it for no one.
 * @param {any} rt @param {string} itemId @param {string[]} names  the handles the edit names, lowercased
 */
function leaveOut(rt, itemId, names) {
  for (const x of rt.delivery.entriesFrom(itemId)) {
    const handle = String(rt.store.pending.session(x.sessionId)?.handle ?? '').toLowerCase();
    if (x.state === 'waiting' && !names.includes(handle) && rt.delivery.cancel(x.sessionId, x.id)) removedUnread(rt, x);
  }
}

/** An entry’s states once its agent was handed the message. */
const GIVEN = new Set(['taken', 'delivered', 'failed']);

/** The handles a message @-mentions, lowercased. @param {any} rt @param {string} text @returns {string[]} */
const named = (rt, text) => parseMentions(text, rt.personas.handles()).map((h) => h.toLowerCase());

/**
 * The session in the thread’s conversation whose inbox holds the entry waiting, or a 404 as for a queued message that
 * already went: an entry of another conversation is never found from this one.
 * @param {any} rt @param {string} threadId @param {string} entryId
 */
function holderOf(rt, threadId, entryId) {
  const conv = rt.threads.lineage(rt.threads.toWrite(threadId).id).at(-1);
  const se = rt.sessions.in(conv).find((/** @type {any} */ x) => rt.delivery.waiting(x.id).some((e) => e.id === entryId));
  if (!se) throw httpError(404, 'That queued message was already sent or removed.');
  return se;
}

/**
 * Remove: the entry is stopped, so it starts no turn, and the agent that sent it hears it won’t be answered, as it did
 * for a queued wake (#228).
 * @param {any} rt @param {string} threadId @param {string} entryId
 */
export function cancelEntry(rt, threadId, entryId) {
  const se = holderOf(rt, threadId, entryId);
  // The person’s own kept with no item, held when Postbox shut down, has nothing to mark removed (turn-stop.mjs).
  const waiting = rt.delivery.waiting(se.id).find((/** @type {any} */ x) => x.id === entryId);
  if (waiting?.source === 'person' && !waiting.itemId) throw httpError(409, 'This message can’t be removed; it goes as it is.');
  const e = rt.delivery.cancel(se.id, entryId);
  if (e?.source === 'person') return removedUnread(rt, e);
  if (!e?.from) return;
  // An ask to review is found as one that came to nothing; its author reads so at its next turn.
  if (e.source === 'rereview' && isRequired(rt.store.pending.item(e.threadId, e.itemId) ?? {}, se.personaId)) return checkAsks(rt, se.id, { stopped: true });
  const sender = rt.sessions.pendingIn(rt.threads.conversationToWrite(e.threadId)).find((/** @type {any} */ x) => x.handle === e.from);
  const said = clip(rt.store.pending.item(e.threadId, e.itemId)?.text ?? '', 120);
  if (sender && !sender.retiredFork) rt.sessions.tell(sender.id, `The person removed your message (“${said}”) before it was answered. Carry on without it.`);
}

/**
 * The person removed their message for one agent: the item records it (`removedFor`), so that agent reads it was removed,
 * not its words, while others may still get it. Once no agent it went to has it or is still to get it, the item says it
 * was removed before it was read (#1404): it stays in the conversation, as everything said there does.
 * @param {any} rt @param {{ threadId: string, itemId: string, sessionId: string }} e
 */
function removedUnread(rt, { threadId, itemId, sessionId }) {
  const it = rt.store.pending.item(threadId, itemId);
  const removedFor = [...new Set([...(it?.removedFor ?? []), sessionId])];
  const unread = rt.delivery.entriesFrom(itemId).every((/** @type {any} */ x) => x.state === 'stopped');
  rt.threads.patchItem(threadId, itemId, { removedFor, ...(unread ? { removed: { at: Date.now() } } : {}) });
}

/**
 * Send now: the agent’s turn stops as for the person’s own Send now (stopForSendNow), and a turn takes this entry
 * alone. The agent’s other waiting entries go in the turn after it.
 * @param {any} rt @param {string} threadId @param {string} entryId
 */
export function sendEntryNow(rt, threadId, entryId) {
  const se = holderOf(rt, threadId, entryId);
  // A turn its run clock holds would only be held in memory, with the entry already taken (#1526).
  if (rt.runClock) refuseWhileHeld(rt, se.id, 'send-now-queued');
  // Before the agent is stopped: a message whose file is still on its way can’t be given yet (#2064).
  const held = rt.delivery.waiting(se.id).find((/** @type {any} */ x) => x.id === entryId);
  if (held && waitsForFile(rt.store, held)) throw httpError(409, 'This message’s file is still uploading. It goes to the agent once the file arrives.');
  stopForSendNow(rt, se.id);
  const e = rt.delivery.waiting(se.id).find((/** @type {any} */ x) => x.id === entryId);
  if (!e || !rt.turnService.takeAlone(e)) throw httpError(404, 'That queued message was already sent or removed.');
  return { ok: true };
}

/**
 * A turn takes one waiting entry alone, ahead of the agent’s other entries, which wait for the turn after it: Send now’s
 * take, once the agent’s turn is stopped. Returns whether it was still waiting to be taken.
 * @param {any} rt @param {{ id: string, sessionId: string }} entry
 */
export function sendEntryAlone(rt, { id, sessionId }) {
  const turnId = newId('turn');
  const [e, ...notes] = rt.delivery.takeOne(sessionId, id, turnId);
  if (!e) return false;
  const message = { ...withNotices(rt, messageOf(rt, e), notes), turnId, fromEntries: true, entriesWait: true, ...retryMarks([e]) };
  rt.turnService.run(sessionId, message, { threadId: e.threadId });
  return true;
}
