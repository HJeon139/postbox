// A message that waits for an agent, handed to a temporary one (#2417; designs/architecture/child-sessions.md, “A message
// handed over”). An agent with thirty messages waiting was asked to give each to a child, and it made the queue no shorter:
// each took its agent’s turn first, and then the child’s result took another. Handed over, a message takes neither: the
// child’s answer goes to who wrote it, and its agent has a note in its next turn. When the child leaves work on a branch,
// or didn’t finish, its agent is woken as ever, since that is its to act on.

import { failedNote } from './turns.mjs';

/** Whether the person wrote it. @param {any} entry */
export const fromPerson = (entry) => entry.source === 'person' || entry.from === 'you';

/**
 * The message, as a start may hand it over, or why it can’t be. @param {any} rt @param {string} sessionId @param {string | undefined} itemId
 * @param {boolean} [person]  the person’s may be answered: Postbox starts the child, and the message still reaches its agent (busy-handover.mjs)
 * @returns {{ entry?: any, no?: string }}
 */
export function toHand(rt, sessionId, itemId, person = false) {
  if (!itemId) return {};
  const entry = rt.delivery.waiting(sessionId).find((/** @type {any} */ e) => e.itemId === itemId);
  if (!entry) return { no: `No message ${itemId} waits for you. Leave \`message\` out, and say all the agent needs in \`task\`.` };
  // Its words are the person’s to change until you read them, and they asked you, not a helper.
  if (fromPerson(entry)) return person ? { entry } : { no: 'The person wrote that to you, so answer it yourself, in its turn.' };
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
  const who = fromPerson(entry) ? 'the person' : entry.from;
  return `${task}\n\nThe message, which ${who} wrote to the agent that started you, and which your result answers:\n\n${failedNote(it)}${String(it?.text ?? '')}`;
}

/** What a child keeps of the message it answers. @param {any} entry */
export const handedOf = (entry) => ({ from: entry.from, threadId: entry.threadId, itemId: entry.itemId, ...(fromPerson(entry) ? { person: true } : {}) });

/**
 * What its agent hears besides, when the child’s answer didn’t go to who wrote, or '': the message has left its queue, so
 * nothing else would say that they still wait. @param {any} rt @param {any} child @returns {string}
 */
export function stillOwed(rt, { handed, by }) {
  if (!handed || !rt.store.pending.session(by) || !senderOf(rt, by, handed.from)) return '';
  return `\n\n${handed.from} hasn’t heard this, and still waits for an answer to the message you handed over [${handed.itemId}]. Answer it with an @-mention.`;
}

/**
 * A child that had a message to answer is done: its answer goes to who wrote, and its agent has a note. False when it’s its
 * agent’s to act on instead: it didn’t finish, said nothing, left work, or who wrote has gone. files: where any it left outside
 * a branch are, which both hear, since its answer may speak of them (#2426).
 * @param {any} rt @param {any} se @param {any} child @param {{ how: string, said: string, branch?: string | null, files?: string }} end @returns {boolean}
 */
export function answered(rt, se, child, { how, said, branch, files = '' }) {
  const { handed, by, replyTo } = child;
  if (!handed || how !== 'done' || !said || branch) return false;
  if (handed.person) return answeredPerson(rt, se, child, said + files);
  const to = senderOf(rt, by, handed.from);
  const parent = rt.store.pending.session(by);
  if (!to || !parent) return false;
  const retryId = `child:${se.id}`;
  const answer = `${se.handle}, a temporary agent, answered for ${parent.handle} what you wrote to it [${handed.itemId}], and has left the room:\n\n${said}${files}`;
  rt.delivery.send({ sessionId: to.id, threadId: handed.threadId, source: 'result', text: answer, from: se.handle, retryId });
  const note = `${se.handle} answered ${handed.from} for you, on the message you handed it [${handed.itemId}], and has left the room. There’s nothing to do. It said:\n\n${said}${files}`;
  rt.delivery.send({ sessionId: by, threadId: replyTo, source: 'notice', text: note, retryId });
  return true;
}

/**
 * The person has its answer in the thread they wrote in; its agent hears what it said, and still reads their message.
 * @param {any} rt @param {any} se @param {any} child @param {string} said
 */
function answeredPerson(rt, se, { handed, by, replyTo }, said) {
  if (!rt.store.pending.session(by)) return false;
  const note = `${se.handle} answered the person for you while you worked, on what they wrote to you [${handed.itemId}], and has left the room. They have its answer. They wrote it while your last turn ran, and that turn went on to its end without it, so anything it asked of that turn didn’t happen there: check what you did against it before you say what you did. Answer them again only to correct it or add what only you know, and do what their message asks of you now. It said:\n\n${said}`;
  rt.delivery.send({ sessionId: by, threadId: replyTo, source: 'notice', text: note, retryId: `child:${se.id}` });
  return true;
}
