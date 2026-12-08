// What comes back from a topic or side thread to its conversation (#93, #128): Send to conversation on a message, and
// Summarize back, which asks the thread’s agent for a summary and posts it there. The conversation’s agents read it
// at their next turn; nothing wakes them. Functions take the Runtime first (designs/architecture/code-size.md, “What a move may change”).

import { positionOf } from '../shared/item-index.mjs';
import { clip, httpError, tooLongToSend } from './helpers.mjs';
import { presentIn, sideSession, threadPersona } from './side-threads.mjs';

/** “Send to conversation”: a message from a topic or side thread (#128) is posted in its conversation, for you and its agents. */
export function shareToConversation(rt, topicId, itemId) {
  const topic = rt.thread(topicId);
  if (topic.kind !== 'topic' && topic.kind !== 'side') throw httpError(409, 'Only messages in a topic or side thread can be sent to the conversation.');
  const it = rt.store.pending.item(topicId, itemId);
  if (!it?.text) throw httpError(404, 'That reply has no text to send.');
  if (it.sharedAt) throw httpError(409, 'That reply is already in the conversation.');
  // Part of a summary still being written: the whole summary is posted when it’s done (#93).
  if ([...rt.turns.values()].some((x) => x.id === it.turnId && x.summarizeTo))
    throw httpError(409, 'This reply is part of a summary that’s still being written. It’s posted in the conversation when it’s done.');
  // A topic's reply keeps the question it answers (#111): the person's last message before it.
  const items = topic.kind === 'topic' && it.kind === 'agent' ? rt.store.items(topicId) : [];
  const index = positionOf(items, it.id);
  const question = index >= 0 ? items.slice(0, index).findLast((item) => item.kind === 'user')?.text : undefined;
  rt.threads.patchItem(topicId, itemId, { sharedAt: Date.now() });
  return rt.shareText(topic.parentId, { fromThreadId: topicId, handle: it.kind === 'user' ? null : it.handle, text: it.text, question });
}

/**
 * “Summarize back” (#93, #225): an agent of a topic or side thread writes a short summary, which is posted in the
 * conversation, marked as from that thread. The person starts it; an agent’s own outcome post is the other way back
 * (server/bring.mjs, #382), and a summary turn isn’t offered it (intent.md, principle 7).
 * It wakes no one, so it doesn’t count against the wake limit: a summary’s @-mentions wake no one
 * (server/mention-entries.mjs).
 * @param {any} rt @param {string} topicId @param {{ handle?: unknown } | null} [opts]  handle: in a side thread, the agent to write it
 */
export function summarizeBack(rt, topicId, opts) {
  const topic = rt.thread(topicId);
  // Any JSON may come: a value that isn’t an object has no handle.
  const handle = opts?.handle ?? null;
  if (topic.kind !== 'topic' && topic.kind !== 'side') throw httpError(409, 'Only a topic or side thread can be summarized back.');
  const p = summaryWriter(rt, topic, handle);
  const se = p && sideSession(rt, topic, p.id, 'you');
  if (!se) throw httpError(409, 'No agent is in this thread to summarize it.');
  // One at a time, so a second click or a second tab can’t post it twice (#93).
  if (rt.summarizing(topicId)) throw httpError(409, 'A summary is already on its way. It’s posted in the conversation when it’s written.');
  // Kept on the thread for the panel’s button, until the turn ends or is stopped. A restart can leave it
  // behind an idle agent, which the panel treats as done; the check above looks at the turns themselves.
  rt.threads.patch(topicId, { summaryPending: { sessionId: se.id, at: Date.now() } });
  rt.threads.addItem(topicId, { kind: 'voice', text: 'Asked for a summary to send back to the conversation' });
  const what = topic.kind === 'side' ? 'side thread' : 'topic thread';
  const text = `Summarize this ${what} for the main conversation: what was decided, what changed, and anything still open. One short paragraph, no headings. It will be posted there as your summary.`;
  // A command entry (designs/rooms-at-scale.md, “What an entry is”), marked a summary’s, so the turn that takes it posts
  // its reply in the thread’s parent (summaryOf in turns.mjs).
  rt.delivery.send({ sessionId: se.id, threadId: topicId, source: 'command', text: 'Summarize this thread', message: { kind: 'notice', text, summary: true } });
  return { ok: true };
}

/**
 * Who writes a thread’s summary. A topic thread’s agent: the one that spoke last there, else the one it started with
 * (#228). A side thread’s two (#225): the one the person names, else the one that started it, by waking the other.
 * @param {any} rt @param {any} t @param {unknown} handle
 */
function summaryWriter(rt, t, handle) {
  if (handle != null && typeof handle !== 'string') throw httpError(400, 'Name the agent to write the summary by its handle, such as “critic”.');
  const name = handle?.trim().replace(/^@/, '').toLowerCase();
  if (t.kind === 'topic') {
    if (name) throw httpError(400, 'A topic thread’s summary is written by its own agent: leave out the agent’s name.');
    // Its agent deleted since: another still in the conversation writes it, never a fresh session of the one deleted.
    return threadPersona(rt, t);
  }
  const pair = String(t.pair ?? '').split('|');
  const chosen = name ? pair.find((x) => x.toLowerCase() === name) : null;
  if (name && !chosen) throw httpError(400, `@${clip(name, 40)} isn’t in this side thread. Name ${pair.map((x) => `@${x}`).join(' or ')}.`);
  // Only one in the conversation writes it, as the side thread’s menu offers: sideSession would make one that isn’t there
  // a fresh session, deleted or gone any other way (#283).
  const here = presentIn(rt, t);
  const left = pair.filter((x) => here.has(x));
  const both = pair.map((x) => `@${x}`).join(' and ');
  if (!left.length) throw httpError(409, `${both} are no longer in this conversation. @-mention one there to bring it back, then ask again.`);
  if (chosen && !left.includes(chosen)) throw httpError(409, `@${chosen} is no longer in this conversation. Ask @${left[0]} to write the summary.`);
  return here.get(chosen ?? left.find((x) => x !== t.woke) ?? left[0]);
}

/**
 * “Summarize back”, as its turn ends without an error: the reply goes to the conversation the topic branched from. The
 * turn’s replies are what was sent, so they show “Sent to the conversation” and can’t be sent again (#93). Moved from
 * server/runtime.mjs to keep it under its ceiling; endTurn (server/turn-finish.mjs) calls it. Past SENDING.message it isn’t
 * posted, as bring_to_conversation’s text isn’t, and the thread says why (#362).
 * @param {any} rt @param {any} se  the session whose turn ended @param {any} turn @param {readonly any[]} items  the thread’s items
 */
export function postSummary(rt, se, turn, items) {
  if (!turn.summarizeTo || !turn.said.trim()) return;
  const tooLong = tooLongToSend('A summary', turn.said, 'Summarize back again for a shorter one.');
  if (tooLong) {
    rt.threads.addItem(turn.threadId, { kind: 'system', variant: 'send-refused', text: tooLong.message });
    return;
  }
  rt.shareText(turn.summarizeTo, { fromThreadId: turn.threadId, handle: se.handle, text: turn.said, summary: true });
  for (const it of items)
    if (it.turnId === turn.id && it.kind === 'agent' && it.text && !it.sharedAt) rt.threads.patchItem(turn.threadId, it.id, { sharedAt: Date.now() });
}

/** Whether a summarize turn is running or queued in a topic or side thread. * A request still waiting in its agent’s inbox counts too (#1425).
 */
export function summarizing(rt, topicId) {
  const waiting = rt.sessions
    .in(rt.threads.conversationToWrite(topicId)) // as written: it decides clearSummaryPending's write (#623)
    .some((/** @type {any} */ se) => rt.delivery.waiting(se.id).some((/** @type {any} */ e) => e.threadId === topicId && e.message?.summary));
  return (
    waiting ||
    [...rt.turns.values()].some((x) => (x.threadId === topicId && x.summarizeTo) || x.pending.some((p) => p.summarizeTo && p.threadId === topicId)) ||
    // One waiting for a stopped turn’s process to exit (#126).
    [...rt.exiting.values()].some((x) => x.held.some((h) => h.summarizeTo && h.threadId === topicId))
  );
}

/**
 * The thread’s summary isn’t pending any more, unless one is still running or queued. ended: a turn that just ended,
 * whose summary queued behind it starts next (takePending), so it stays pending through the handoff.
 * @param {any} rt @param {string} topicId @param {any} [ended]
 */
export function clearSummaryPending(rt, topicId, ended = null) {
  const next = ended?.pending.some((p) => p.summarizeTo && p.threadId === topicId);
  if (!next && !rt.summarizing(topicId)) rt.threads.patch(topicId, (t) => (t.summaryPending ? { summaryPending: null } : null));
}

/**
 * Posts text from a topic or side thread in its conversation. The conversation’s agents read it at the start of
 * their next turn rather than being woken by it, so sharing costs no turn; an agent’s own post wakes the agents it
 * @-mentions, and server/bring.mjs does that. agent: the agent posted it itself with
 * bring_to_conversation, the thread’s outcome or what the person asked for (#128, #382).
 */
export function shareText(rt, threadId, { fromThreadId, handle, text, summary = false, agent = false, question = undefined }) {
  const from = rt.store.pending.thread(fromThreadId); // its title, as written: a topic held behind a commit counts (#623)
  // The conversation’s agents read it at the start of their next turn, with everything else they missed.
  return rt.threads.addItem(threadId, {
    kind: 'shared',
    fromThreadId,
    fromTitle: from?.title ?? '',
    handle,
    text,
    summary,
    ...(agent ? { agent } : {}),
    ...(question === undefined ? {} : { question }),
  });
}
