// Whom a message’s mentions name, with @all as every agent in the room (#2261; designs/rooms-at-scale.md, “@all: every
// agent in the room”). The person’s message (send-message.mjs), an agent’s reply (mention-entries.mjs) and what its
// tools post (tool-post-mentions.mjs) read their mentions here; each then wakes the handles as it wakes any. Functions
// take the Runtime first, as waiting code does until Turns is a service.

import { namesAll, parseMentions } from '../shared/text.mjs';

/**
 * The handles of the agents in a thread’s conversation now, as written: not a retired session’s (#228), nor a retired
 * persona’s, whose session stays in the room though no mention reaches it and a new agent may have its handle.
 * @param {any} rt @param {string} threadId @returns {string[]}
 */
function agentsHere(rt, threadId) {
  const here = rt.sessions.pendingIn(rt.threads.conversationToWrite(threadId)).filter((/** @type {any} */ se) => !se.retiredFork);
  const personas = here.map((/** @type {any} */ se) => rt.persona(se.personaId));
  // Not a temporary agent, which is there for its one task (children.mjs): its own name still reaches it.
  return personas.filter((/** @type {any} */ p) => p && !p.retired && !p.child).map((/** @type {any} */ p) => p.handle);
}

/**
 * Whom a message names: `named`, by handle; `all`, whether @all does; and `handles`, everyone it names, each once.
 * @param {any} rt @param {string} threadId @param {string} text
 * @param {((itemId: string, said: string, more?: boolean) => boolean) | null} [isCopy]  copiedLine’s, for an agent’s message
 * @returns {{ named: string[], all: boolean, handles: string[] }}
 */
export function mentionedIn(rt, threadId, text, isCopy = null) {
  const known = rt.personas.handles();
  const named = parseMentions(text, known, isCopy);
  const all = namesAll(text, known, isCopy);
  return { named, all, handles: all ? [...new Set([...named, ...agentsHere(rt, threadId)])] : named };
}

/**
 * Wakes the agents an agent’s message names, and keeps on the message that @all named them and whom it reached. The
 * mark goes first, since an idle agent’s turn is built inside its wake and reads it (toEveryAgent); whom it reached
 * goes after, since a wake may not go (an agent that can’t be reached).
 * @param {any} rt @param {{ threadId: string, itemId: string, all: boolean }} message
 * @param {string[]} handles @param {(handle: string) => boolean} wake  wakes one, and says whether the message reached it
 */
export function wakeEach(rt, { threadId, itemId, all }, handles, wake) {
  if (all) rt.threads.patchItem(threadId, itemId, { toAll: true });
  const to = handles.filter(wake);
  if (all) rt.threads.patchItem(threadId, itemId, { to });
}

/**
 * What an agent reads after a message that @all sent to the room, or nothing: without it every agent answers where one
 * answer, or none, is enough. A question needs its “nothing”, since a reaction wakes no one and the agent that asked
 * would never go on. It names no one with an @, so a copy of it wakes no one.
 * @param {any} item  the message, or null when it’s gone
 */
export const toEveryAgent = (item) =>
  item?.toAll
    ? `\n(This went to every agent here. If it asks anything of you, answer for your part, even if only to say you have nothing. If it only tells you something, react to ${item.id} with end: true.)`
    : '';
