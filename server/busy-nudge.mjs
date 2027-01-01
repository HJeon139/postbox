// A word into an agent’s running turn once it has worked for two minutes and someone waits for it (#2413;
// designs/architecture/child-sessions.md, “Steering an agent to a child, not a subagent”). Nothing is stopped, and it’s
// said once a turn. Only where the harness takes a message mid-turn, which its adapter gives (ctx.busy). A temporary
// agent isn’t nudged, as the work was handed to it, though its parent’s later message reaches its turn
// (parent-word.mjs); nor is one that waits on the person.

import { afterNote } from './busy-handover.mjs';
import { takeable } from './entry-held.mjs';
import { parentWordHook } from './parent-word.mjs';

/** How long a turn runs before its agent hears. */
export const BUSY_MS = 2 * 60_000;

/** @typedef {{ turn: any, say: (text: string) => void, long: boolean }} Busy  long: it has run for BUSY_MS */
/** The turns that can be told, by session. @type {WeakMap<object, Map<string, Busy>>} */
const busy = new WeakMap();

/** “The person”, “critic”, “The person and critic”, or “critic and 2 others”. @param {any[]} waiting */
function whoWaits(waiting) {
  // Without the @, so a copy wakes no one.
  const who = [...new Set(waiting.map((e) => (e.from === 'you' || e.source === 'person' ? 'The person' : String(e.from ?? 'Postbox').replace(/^@/, ''))))];
  who.sort((a, b) => Number(b === 'The person') - Number(a === 'The person'));
  if (who.length > 2) return `${who[0]} and ${who.length - 1} others`;
  return who.join(' and ');
}

/** @param {any[]} waiting */
const words = (waiting) => {
  // Say the message waits whole and arrives on its own so a busy agent doesn’t ask the person to send it again (#2916).
  const arrives =
    waiting.length === 1
      ? 'Their message waits in full and arrives by itself once this turn ends, so don’t ask for it again.'
      : 'Their messages wait in full and arrive by themselves once this turn ends, so don’t ask for them again.';
  return `[Postbox] ${whoWaits(waiting)} wrote to you. ${arrives} Unless you’ll finish within a minute, hand off what’s left and your findings with Postbox’s start_agent tool (its result wakes you), then end your turn saying what’s under way. Don’t use a subagent: ending your turn can stop it.`;
};

/** Says it, if the turn has run for long, someone waits, and no card of its own holds it. @param {any} rt @param {string} sessionId */
function tell(rt, sessionId) {
  const turns = busy.get(rt);
  const b = turns?.get(sessionId);
  if (!turns || !b) return;
  if (rt.turns.get(sessionId) !== b.turn || b.turn.closed) return void turns.delete(sessionId);
  if (!b.long || [...rt.permissionWaits.values()].some((/** @type {any} */ w) => w.sessionId === sessionId)) return;
  const waiting = takeable(rt.delivery, sessionId).filter((/** @type {any} */ e) => e.source !== 'notice');
  if (!waiting.length) return;
  turns.delete(sessionId);
  // Read before it’s said: an agent may start its own helper as it reads it, within the same millisecond.
  const told = Date.now();
  b.say(words(waiting));
  afterNote(rt, sessionId, b.turn, told);
}

/** A message that starts to wait for an agent at work may be what there is to tell it. @param {any} rt */
export function listenBusy(rt) {
  busy.set(rt, new Map());
  rt.bus.on('entry.held', (/** @type {any} */ { sessionId }) => tell(rt, sessionId));
}

/**
 * What a turn’s adapter is given to offer a way into its running turn. A temporary agent’s carries its parent’s later
 * message (parent-word.mjs) and what its kin run (agents-running.mjs), never this word. @param {any} rt @param {any} turn
 * @returns {{ busy?: (say: (text: string) => unknown) => void }}
 */
export function busyHook(rt, turn) {
  const { sessionId } = turn;
  if (rt.store.pending.persona(rt.store.pending.session(sessionId)?.personaId)?.child) return parentWordHook(rt, turn);
  return {
    busy: (say) => {
      const b = { turn, say, long: false };
      busy.get(rt)?.set(sessionId, b);
      const timer = setTimeout(() => {
        rt.watchdogs.delete(timer);
        b.long = true;
        if (busy.get(rt)?.get(sessionId) === b) tell(rt, sessionId);
      }, rt.config.busyMs ?? BUSY_MS);
      timer.unref?.();
      rt.watchdogs.add(timer); // cleared as Postbox closes (runtime-close.mjs)
    },
  };
}
