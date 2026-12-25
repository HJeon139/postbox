// Telling whoever writes to a temporary agent that has left, or had a message waiting for it, that it’s gone and whom to ask
// (#1614; designs/architecture/child-sessions.md, “The child’s life”).

import { parseMentions } from '../shared/text.mjs';

/** @typedef {[string, { by: string, told?: string[] }]} Gone  a child that has left: its name, its parent, and the agents told so */

/** @param {Gone} gone */
const goneText = ([name, { by }]) =>
  `${name} was a temporary agent and has left the room, so it didn’t get your message.${by ? ` Ask @${by}, who started it.` : ''}`;

/**
 * Tells whoever wrote to a child that has left: an agent by an entry that wakes it, since it may wait for an answer;
 * the person by a line under their message. Its parent isn’t told: its result said so. Another agent is told once of each,
 * since one that answers “brisk-otter has left” with its name again would be woken without end.
 * @param {any} rt @param {{ threadId: string, from?: string }} message @param {Gone[]} all
 */
export function tellGone(rt, { threadId, from }, all) {
  const gone = all.filter(([, g]) => from === 'you' || (g.by !== from && !g.told?.includes(from ?? '')));
  if (!gone.length) return;
  const text = gone.map(goneText).join(' ');
  const conv = rt.threads.conversationToWrite(threadId);
  const author = from && from !== 'you' ? rt.sessions.pendingIn(conv).find((/** @type {any} */ x) => x.handle === from) : null;
  if (author) {
    rt.delivery.send({ sessionId: author.id, threadId, source: 'check', text, message: { kind: 'notice', text } });
    const told = Object.fromEntries(gone.map(([name, g]) => [name, { ...g, told: [...(g.told ?? []), author.handle] }]));
    rt.threads.patch(conv, (/** @type {any} */ t) => ({ closed: { ...t.closed, ...told } }));
  } else if (from === 'you') rt.threads.addItem(threadId, { kind: 'system', variant: 'child-gone', text });
}

/**
 * A message that’s final may name children that have left: its author is told, once for the message. Only one its author
 * wrote to the room: the person’s, or a reply of an agent’s turn that wasn’t stopped.
 * @param {any} rt @param {{ threadId: string, item: any }} final
 */
export function mentionsGone(rt, { threadId, item }) {
  const reply = item.kind === 'agent' && item.turnId && item.via !== 'terminal' && item.status !== 'stopped';
  if (item.kind !== 'user' && !reply) return;
  const from = reply ? item.handle : 'you';
  const closed = rt.store.pending.thread(rt.threads.conversationToWrite(threadId))?.closed;
  if (!closed) return;
  const named = parseMentions(item.text ?? '', Object.keys(closed)).filter((h) => h !== from);
  if (named.length)
    tellGone(
      rt,
      { threadId, from },
      named.map((h) => [h, closed[h]]),
    );
}
