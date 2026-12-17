// A message that waits for an agent, handed to a temporary one (#2417; designs/architecture/child-sessions.md, “A message
// handed over”). An agent with thirty messages waiting was asked to give each to a child, and it made the queue no shorter:
// each took its agent’s turn first, and then the child’s result took another. Handed over, a message takes neither: the
// child’s answer goes to who wrote it, and its agent has a note in its next turn. When the child leaves work on a branch,
// or didn’t finish, its agent is woken as ever, since that is its to act on.

import { failedNote } from './turns.mjs';

/** The message, as a start may hand it over, or why it can’t be. @param {any} rt @param {string} sessionId @param {string | undefined} itemId @returns {{ entry?: any, no?: string }} */
export function toHand(rt, sessionId, itemId) {
  if (!itemId) return {};
  const entry = rt.delivery.waiting(sessionId).find((/** @type {any} */ e) => e.itemId === itemId);
  if (!entry) return { no: `No message ${itemId} waits for you. Leave \`message\` out, and say all the agent needs in \`task\`.` };
  // Its words are the person’s to change until you read them, and they asked you, not a helper.
  if (entry.source === 'person' || entry.from === 'you') return { no: 'The person wrote that to you, so answer it yourself, in its turn.' };
  if (entry.source !== 'mention') return { no: 'Only a message another agent wrote to you can be handed over.' };
  const from = senderOf(rt, sessionId, entry.from);
  // A temporary agent stays only while its question is open, and it would leave before the answer.
  if (from && rt.store.pending.persona(from.personaId)?.child) return { no: `${entry.from} is a temporary agent that waits for your own answer.` };
  return { entry };
}

/** @param {any} rt @param {string} sessionId @param {string} handle  who wrote */
const senderOf = (rt, sessionId, handle) =>
  rt.sessions.pendingIn(rt.threads.conversationToWrite(rt.store.pending.session(sessionId).threadId)).find((/** @type {any} */ s) => s.handle === handle);

/** The child’s task with the message in it. @param {any} rt @param {string} task @param {any} entry */
export function taskWith(rt, task, entry) {
  const it = rt.store.pending.item(entry.threadId, entry.itemId);
  return `${task}\n\nThe message, which ${entry.from} wrote to the agent that started you, and which your result answers:\n\n${failedNote(it)}${String(it?.text ?? '')}`;
}

/** The message is the child’s now, so it starts no turn of its agent’s. What the child keeps of it. @param {any} rt @param {any} entry */
export function handOver(rt, entry) {
  rt.delivery.deliveredNow([entry]);
  return { from: entry.from, threadId: entry.threadId, itemId: entry.itemId };
}

/**
 * A child that had a message to answer is done: its answer goes to who wrote, and its agent has a note. False when it’s its
 * agent’s to act on instead: it didn’t finish, said nothing, left work, or who wrote has gone.
 * @param {any} rt @param {any} se @param {any} child @param {{ how: string, said: string, branch?: string | null }} end @returns {boolean}
 */
export function answered(rt, se, child, { how, said, branch }) {
  const { handed, by, replyTo } = child;
  if (!handed || how !== 'done' || !said || branch) return false;
  const to = senderOf(rt, by, handed.from);
  const parent = rt.store.pending.session(by);
  if (!to || !parent) return false;
  const retryId = `child:${se.id}`;
  const answer = `${se.handle}, a temporary agent, answered for ${parent.handle} what you wrote to it [${handed.itemId}], and has left the room:\n\n${said}`;
  rt.delivery.send({ sessionId: to.id, threadId: handed.threadId, source: 'result', text: answer, from: se.handle, retryId });
  const note = `${se.handle} answered ${handed.from} for you, on the message you handed it [${handed.itemId}], and has left the room. There’s nothing to do. It said:\n\n${said}`;
  rt.delivery.send({ sessionId: by, threadId: replyTo, source: 'notice', text: note, retryId });
  return true;
}
