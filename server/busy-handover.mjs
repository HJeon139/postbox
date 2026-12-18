// What Postbox does when an agent goes on working a minute after it was told someone waits (busy-nudge.mjs): it starts
// a temporary agent to answer for it. In a long room on 17 December 2026, a Codex agent at low effort was told with 13
// files left, said “I’m continuing with files 11 through 20”, and the person waited 5 min 17 s; it was told four times
// and never handed anything off. The busy agent’s turn goes on: nothing of its own is cut.
//
// A teammate’s message is handed over, as an agent hands one (#2417, child-handed.mjs). The person’s is answered, and
// still reaches the agent at its turn’s end with the answer, so a “stop” or a change of plan does (the owner, 17
// December 2026).

import { startAgent } from './children.mjs';

/** How long after the note Postbox answers for an agent still at work. */
export const IGNORED_MS = 60_000;

/** @param {string} handle */
const task = (handle) =>
  `${handle} is busy with a long task and can’t answer until it ends, so Postbox started you to answer the message below for it. Answer from the project and what you can find, and change no files. If only ${handle} can answer, say what you can, and that ${handle} will answer once its work ends. If it asks for something to be done, such as to stop, change course or wait, you can’t do it for ${handle}: say so plainly, and that ${handle} will read it when its current turn ends, and don’t say it’s done.`;

/**
 * Once the note is said: a minute on, if the same turn still runs, its agent started no helper meanwhile, and messages
 * still wait, a helper answers each. @param {any} rt @param {string} sessionId @param {any} turn
 * @param {number} told  when, read before it was said: an agent that starts a helper as it reads it, in the same turn of
 *   the event loop, started it after the note, and a clock read later could put it before
 */
export function afterNote(rt, sessionId, turn, told) {
  turn.toldBusy = told; // for its end (listenDropped)
  const timer = setTimeout(() => {
    rt.watchdogs.delete(timer);
    void answerFor(rt, sessionId, turn, told);
  }, rt.config.ignoredMs ?? IGNORED_MS);
  timer.unref?.();
  rt.watchdogs.add(timer); // cleared as Postbox closes (runtime-close.mjs)
}

/** @param {any} rt @param {string} sessionId @param {any} turn @param {number} told  when */
async function answerFor(rt, sessionId, turn, told) {
  if (rt.closing || turn.closed || rt.turns.get(sessionId) !== turn) return;
  // It started one itself since: it acted on the note (children.mjs keeps when, on its turn).
  if ((turn.childStarted ?? 0) >= told) return;
  const se = rt.store.pending.session(sessionId);
  const waiting = rt.delivery.waiting(sessionId).filter((/** @type {any} */ e) => e.source === 'mention' || e.source === 'person');
  // One at a time: each start reads the queue again, and one taken meanwhile is refused, not answered twice.
  turn.answeredFor = true; // it went on working, so its work wasn’t dropped (listenDropped)
  for (const e of waiting) await startAgent(rt, sessionId, turn, { task: task(se.handle), message: e.itemId, here: true }, { byPostbox: true });
}

/**
 * A turn that ended after the note having started nothing: its agent hears so in its next turn. A Codex agent told with
 * 14 files left said it was handing them off, ended its turn with “files 7–20 are underway”, and called nothing; the turn
 * ended within the minute, so no helper of Postbox’s started either, and the work was dropped (a UAT run, 17 December
 * 2026). It may have finished the work itself, so the note says what to do only if some is left. @param {any} rt
 */
export function listenDropped(rt) {
  rt.bus.on('turn.ended', (/** @type {any} */ { turn, se }) => {
    if (!turn.toldBusy || turn.answeredFor || (turn.childStarted ?? 0) >= turn.toldBusy) return;
    // What waited for it starts its next turn, which then has the note. With nothing waiting, as when the person took their
    // message back, nobody’s would, and the work it said was under way would wait until someone wrote: it wakes it.
    if (rt.delivery.waiting(se.id).length) return void rt.sessions.tell(se.id, DROPPED);
    const message = { kind: 'notice', text: DROPPED };
    rt.delivery.send(
      { sessionId: se.id, threadId: turn.threadId, source: 'check', text: 'Work said to be under way, with nothing on it', message },
      { wake: true },
    );
  });
}

const DROPPED =
  'You started no temporary agent after Postbox’s note in your last turn. If you said work was handed off or under way, nothing is doing it: finish it yourself, or start one with start_agent now, and correct what you said.';
