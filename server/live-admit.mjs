// Whether a message enters a Claude Code process that outlived its turn (#1975; designs/508/1975-live-process.md,
// “Which message enters a live process”). The runtime asks before the message’s turn begins, so a message that can’t
// enter waits with nothing begun: for the exit, or, one kept out only by a job’s report, until that has come
// (letHeldIn, live-process.mjs). The adapter decides from the arguments (claude-admit.mjs), and the runtime adds what
// only it knows (enters).

import { attachedFiles } from './adapters/attached-files.mjs';
import { stopOnAbort } from './adapters/process-group.mjs';
import { hostOf } from './remote/placement.mjs';
import { takenBack } from './store-outage.mjs';
import { arrival } from './turn-batch.mjs';
import { adapterContext } from './turn-context.mjs';
import { newTurn } from './turn-new.mjs';

/**
 * Which messages may use the session’s live process at all, the one rule enters() and runTurn both read: not a slash
 * command, a host turn’s attach or a summary’s turn, which the CLI runs as the prompt of a process of its own, and only
 * while the agent still runs here, on the backend that runs the process. An agent moved to a host or to another backend
 * since starts its turn there, though the arguments a fallback model gives might match.
 * @param {any} rt @param {any} se @param {any} execution @param {any} message @param {{ summarizeTo: string|null }} o
 */
export function mayUse(rt, se, execution, message, { summarizeTo }) {
  if (message.slash === true || typeof message.attach === 'string' || summarizeTo) return false;
  const persona = rt.persona(se.personaId);
  return !hostOf(persona) && rt.placement.registeredAdapter(persona)?.name === execution.backend;
}

/**
 * Whether `message` would enter the session’s idle live process now: the process outlived its turn and hasn’t refused a
 * message, nothing waits ahead of the message (execution.held), the session has no turn running, mayUse allows the
 * message, and the adapter admits it. The probe is a turn that’s never begun: the arguments read its token (the
 * process’s) and the rules the person allowed once, which the real turn takes at its start.
 * @param {any} rt @param {any} se @param {any} execution @param {any} message @param {{ summarizeTo: string|null }} o
 */
export function enters(rt, se, execution, message, { summarizeTo }) {
  return !execution.held.length && fits(rt, se, execution, message, { summarizeTo });
}

/** Whether the message that has waited longest for the process would enter it now. @param {any} rt @param {any} se @param {any} execution */
export function heldEnters(rt, se, execution) {
  const [next] = execution.held;
  return Boolean(next) && fits(rt, se, execution, next.message, next);
}

/** enters(), whatever waits ahead. @param {any} rt @param {any} se @param {any} execution @param {any} message @param {{ summarizeTo: string|null }} o */
function fits(rt, se, execution, message, { summarizeTo }) {
  if (!execution.outlived || execution.refused || rt.turns.has(se.id) || typeof execution.control.admit !== 'function') return false;
  if (!mayUse(rt, se, execution, message, { summarizeTo })) return false;
  return execution.control.admit(rt.s.sessions[se.id] ?? se, message, probeContext(rt, se, execution, message)) !== null;
}

/**
 * The context a turn for `message` would have in the session’s live process now, from a turn that’s never begun: its
 * token is the process’s, and it takes the rules the person allowed once, as the real turn does at its start.
 * @param {any} rt @param {any} se @param {any} execution @param {any} [message]
 */
export function probeContext(rt, se, execution, message = { kind: 'user', text: '' }) {
  const probe = newTurn(se, message, rt.persona(se.personaId), { where: se.threadId, slash: false, summarizeTo: null, asked: null });
  probe.token = execution.token;
  probe.allowOnce = se.allowOnce ?? [];
  // With the message’s attached files, as the real turn reads them (turn-run.mjs): each one’s Read rule is an argument a
  // process started for it would have, so a message with a file waits for the exit rather than failing at the write.
  const ctx = adapterContext(rt, se, probe);
  ctx.readFiles = attachedFiles(message, ctx.pathOf);
  return ctx;
}

/**
 * The live process turned the message away at the write: it was never taken, and goes back (putBack). The process
 * takes no message from then on (`refused`, which enters() reads): the check and the write disagreed about it, so
 * admitting the message again would only write and refuse it again, in a loop (found in review of #2172).
 * Not when a job’s report came between the two: the check says no then as well, until the report is given (#2790).
 * @param {any} execution
 */
export function refusedAtWrite(execution) {
  if (execution && !execution.control.reporting?.()) execution.refused = true;
  return Object.assign(new Error('Claude Code’s running process could no longer take the message.'), { name: 'AbortError', notTaken: true });
}

/**
 * A turn’s Stop from the moment it joins the live process until its message is written (writeInto), which attaches
 * the turn’s own: a Stop while the message is made, as its review pictures are read, ends the process with the jobs
 * it keeps, as one after the write does (#2819). The process retires at the Stop, so admit refuses the write.
 * Only while it is still the session’s live process: its exit removes its record (processGone), and its group ID may
 * name another process by then (found in review of #2837).
 * @param {any} rt @param {string} sessionId @param {any} execution @param {AbortSignal} signal
 */
export function stopUntilWritten(rt, sessionId, execution, signal) {
  return stopOnAbort(signal, () => {
    if (rt.running.executionOf(sessionId) !== execution) return Promise.resolve({ gone: Promise.resolve() });
    const keep = Array.isArray(signal.reason?.keepJobs) ? signal.reason.keepJobs : [];
    return Promise.resolve(execution.control.stop?.(keep));
  });
}

/**
 * Starts a begun turn in the live process: its message is written in, and what’s returned settles at the turn’s
 * result, as deliver() does. A process that turned it away since enters() asked ends the turn quietly, and its message
 * goes back, never taken (putBack). `early` is the turn’s Stop until now (stopUntilWritten), which the write’s replaces.
 * @param {any} execution @param {any} session @param {any} message @param {any} ctx @param {{ off: () => void }} [early]
 * @returns {Promise<unknown>}
 */
export function writeInto(execution, session, message, ctx, early) {
  early?.off();
  const start = execution.control.admit?.(session, message, ctx);
  if (!start) return Promise.reject(refusedAtWrite(execution));
  return start();
}

/**
 * A turn whose message its live process never took (it refused it at the write, ended before taking it, or found its
 * session too large): the message goes back to where it waited, never taken and not a resend, with what the turn
 * took from its session (takenBack), since its AbortError keeps endTurn from giving that back. Inbox entries reopen
 * (Delivery.untake); a message that came another way, such as a Retry with no entries or one a run clock held, waits
 * for the process’s exit, or starts again at once when the process has gone.
 * @param {any} rt @param {string} sessionId @param {any} turn
 */
export function putBack(rt, sessionId, turn) {
  takenBack(rt, sessionId, turn);
  if (rt.delivery.untake(sessionId, turn.id) > 0) return;
  const asked = turn.asked;
  if (!asked?.message) return;
  // Its own turn id was this turn’s: the next one chooses its own.
  const { turnId: _was, ...message } = asked.message;
  const opts = { summarizeTo: asked.summarizeTo ?? null, threadId: asked.threadId ?? null };
  const live = rt.running.executionOf(sessionId);
  if (live && !live.retiring) live.held.push({ message: { ...message, at: message.at ?? Date.now(), seq: message.seq ?? arrival() }, ...opts });
  else queueMicrotask(() => rt.turnService.run(sessionId, message, opts));
}
