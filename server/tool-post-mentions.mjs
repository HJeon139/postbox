// Who wakes when an agent posts a message through a tool (#2011): open_topic’s first message (topic-open.mjs) and
// bring_to_conversation’s post (bring.mjs). The message’s @-mentions are read as a reply’s are, with a copied line
// naming no one (copied-line.mjs), and the poster left out. The two tools differ only in where each wake’s reply goes.

import { parseMentions } from '../shared/text.mjs';
import { copiedLine } from './copied-line.mjs';

/**
 * The handles a tool post names, its poster’s own left out.
 * @param {import('./runtime.mjs').Runtime} rt @param {any} se  the poster’s session @param {string} text
 * @returns {string[]}
 */
export function namedIn(rt, se, text) {
  return parseMentions(text, rt.personas.handles(), copiedLine(rt, se)).filter((h) => h.toLowerCase() !== se.handle.toLowerCase());
}

/**
 * Wakes each named agent from the posted message itself: each wake points at that message by its id, so every agent
 * named reads the one message, and none is posted again. A post that names agents hands off, so the turn’s reply
 * doesn’t go back to whoever woke it (reply-back.mjs). Returns each wake’s reply.
 * @param {import('./runtime.mjs').Runtime} rt @param {any} se  the poster’s session @param {any} turn  the turn posting
 * @param {string[]} handles  namedIn’s @param {string} text
 * @param {{ replyIn: string, itemId: string }} where  the thread each reply goes to, and the post
 * @returns {string[]}
 */
export function wakeNamed(rt, se, turn, handles, text, { replyIn, itemId }) {
  if (turn && handles.length) turn.named = true;
  return handles.map((h) => rt.agentWake(se.id, h, text, { replyIn, itemId, fromTurnId: turn?.id, prose: true }).message);
}
