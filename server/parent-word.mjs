// A temporary agent at work is told, in its running turn, of a later message from the agent that started it (#2654;
// designs/architecture/child-sessions.md, “A later word from its parent”). Any other message waits for its turn’s end.
// Only where the harness takes a message mid-turn, through the way in its adapter gives (ctx.busy).

import { fromParent } from './child-parent.mjs';
import { takeable } from './entry-held.mjs';

/**
 * The first note of a turn says why to read it now. A later one is short: on Claude Code, notes given before a call are
 * written together (adapters/claude-nudge.mjs). @param {string} parent  its handle, without the @, so a copy of the note
 * wakes no one @param {any[]} fresh @param {boolean} again
 */
function words(parent, fresh, again) {
  const reads = fresh.map((/** @type {any} */ e) => `read_message { id: "${e.itemId}" }`).join(' and ');
  if (again) return `[Postbox] ${parent} wrote to you again. Read that now too: ${reads}.`;
  return `[Postbox] ${parent}, the agent that started you, wrote to you while you work. It may change what you were asked, so read it now, before you go on: ${reads}.`;
}

/**
 * Names each message from its parent that waits for the turn’s agent, once a turn. One named here isn’t named again on a
 * tool’s result (newer-waiting.mjs), unless the harness refused the note. @param {any} rt @param {any} turn
 */
function tell(rt, turn) {
  if (!turn?.say || turn.closed) return;
  /** @type {Set<string>} */
  const named = (turn.namedWaiting ??= new Set());
  const fresh = takeable(rt.delivery, turn.sessionId).filter((/** @type {any} */ e) => e.itemId && !named.has(e.id) && fromParent(rt, e).parent);
  if (!fresh.length) return;
  for (const e of fresh) named.add(e.id);
  const again = Boolean(turn.parentTold);
  turn.parentTold = true;
  // A refused first note leaves the next one to say it all.
  const forget = () => {
    for (const e of fresh) named.delete(e.id);
    if (!again) turn.parentTold = false;
  };
  // Codex answers whether its turn took the note (adapters/codex-steer.mjs).
  Promise.resolve(turn.say(words(String(fresh[0].from).replace(/^@/, ''), fresh, again))).then((took) => {
    if (took === false) forget();
  }, forget);
}

/** A message that starts to wait for a temporary agent at work may be its parent’s. @param {any} rt */
export function listenParentWord(rt) {
  rt.bus.on('entry.held', (/** @type {any} */ { sessionId }) => tell(rt, rt.turns.get(sessionId)));
}

/**
 * What a temporary agent’s adapter is given to offer a way into its running turn (busy-nudge.mjs, busyHook). One that
 * came before the way in was offered is named as it’s offered: Codex offers it once its turn has started there.
 * @param {any} rt @param {any} turn @returns {{ busy: (say: (text: string) => unknown) => void }}
 */
export const parentWordHook = (rt, turn) => ({
  // turn-context.mjs keeps say as turn.say before this runs.
  busy: () => {
    tell(rt, turn);
  },
});
