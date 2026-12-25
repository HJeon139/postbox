// A temporary agent at work is told, in its running turn, of a later message from the agent that started it (#2654;
// designs/architecture/child-sessions.md, “A later word from its parent”). Any other message waits for its turn’s end.
// Only where the harness takes a message mid-turn, through the way in its adapter gives (ctx.busy).

import { fromParent } from './child-parent.mjs';
import { takeable } from './entry-held.mjs';

/** At most this many messages named in one note, the newest; the rest are counted. */
const MOST_NAMED = 3;

/** @param {string} parent  its handle, without the @, so a copy of the note wakes no one @param {any[]} waiting */
function words(parent, waiting) {
  const named = waiting.slice(-MOST_NAMED);
  const reads = named.map((/** @type {any} */ e) => `read_message { id: "${e.itemId}" }`).join(' and ');
  const older = waiting.length - named.length;
  const rest = older ? ` ${older} older from it ${older === 1 ? 'waits' : 'wait'} too, and read_conversation shows them.` : '';
  return `[Postbox] ${parent}, the agent that started you, wrote to you while you work. It may change what you were asked, so read it now, before you go on: ${reads}.${rest}`;
}

/**
 * Names every message from its parent that waits for the agent, when one of them is new to its turn. All of them each
 * time: only the last note given is written, at the turn’s next call (adapters/claude-nudge.mjs). One named here isn’t
 * named again on a tool’s result (newer-waiting.mjs). @param {any} rt @param {string} sessionId
 */
function tell(rt, sessionId) {
  const turn = rt.turns.get(sessionId);
  if (!turn?.parentWord || turn.closed) return;
  const waiting = takeable(rt.delivery, sessionId).filter((/** @type {any} */ e) => e.itemId && fromParent(rt, e).parent);
  turn.namedWaiting ??= new Set();
  if (waiting.every((/** @type {any} */ e) => turn.namedWaiting.has(e.id))) return;
  for (const e of waiting) turn.namedWaiting.add(e.id);
  turn.parentWord(words(String(waiting[0].from).replace(/^@/, ''), waiting));
}

/** A message that starts to wait for a temporary agent at work may be its parent’s. @param {any} rt */
export function listenParentWord(rt) {
  rt.bus.on('entry.held', (/** @type {any} */ { sessionId }) => tell(rt, sessionId));
}

/**
 * What a temporary agent’s adapter is given to offer a way into its running turn (busy-nudge.mjs, busyHook).
 * @param {any} turn @returns {{ busy: (say: (text: string) => void) => void }}
 */
export const parentWordHook = (turn) => ({
  busy: (say) => {
    turn.parentWord = say;
  },
});
