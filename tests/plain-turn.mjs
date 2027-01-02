// What a scripted agent does in a turn its test didn’t script, so no two go on answering each other for ever.

import { cameBack } from './arrange.mjs';

/**
 * A turn a test didn’t script: it says `text`, or ends the exchange with a reaction when only replies that came back
 * started it, as the room guide asks. Words there would go back too, and nothing in Postbox stops agents that go on.
 * @param {any} rt @param {string} sessionId @param {any} message @param {string} [text]
 */
export const plainTurn =
  (rt, sessionId, message, text = 'ok') =>
  async (/** @type {any} */ c) =>
    cameBack(rt, sessionId) ? c.tools.react({ id: message.itemId, emoji: '👍' }) : c.text(text);
