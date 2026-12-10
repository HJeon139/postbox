// Whether a message enters a Claude Code process that outlived its turn (#1975, slice 2, part 2b; designs/508/
// 1975-live-process.md, “Which message enters a live process”). The runtime asks before the message’s turn begins, so a
// message that can’t enter waits for the exit with nothing taken or begun, as in 2a. The adapter decides from the
// arguments (claude-admit.mjs); the runtime adds what only it knows: the process is idle (outlived, with no turn in
// it; the adapter refuses one being ended), nothing waits ahead of the message, and the message isn’t a slash command or a host turn’s attach, whose
// turn the CLI runs as the prompt of a process of its own.

import { attachedFiles } from './adapters/attached-files.mjs';
import { adapterContext } from './turn-context.mjs';
import { newTurn } from './turn-new.mjs';

/**
 * Whether `message` would enter the session’s idle live process now. The probe is a turn that’s never begun: the
 * arguments read its token (the process’s) and the rules the person allowed once, which the real turn takes at its start.
 * @param {any} rt @param {any} se @param {any} execution @param {any} message @param {{ summarizeTo: string|null }} o
 */
export function enters(rt, se, execution, message, { summarizeTo }) {
  if (!execution.outlived || execution.held.length || rt.turns.has(se.id)) return false;
  if (message.slash === true || typeof message.attach === 'string' || summarizeTo || typeof execution.control.admit !== 'function') return false;
  const persona = rt.persona(se.personaId);
  // Only the backend that runs the process: an agent moved to another since starts a process of its own there, though
  // the arguments a fallback model gives might match.
  if (persona?.backend !== execution.backend) return false;
  const probe = newTurn(se, message, persona, { where: se.threadId, slash: false, summarizeTo: null, asked: null });
  probe.token = execution.token;
  probe.allowOnce = se.allowOnce ?? [];
  // With the message’s attached files, as the real turn reads them (turn-run.mjs): each one’s Read rule is an argument a
  // process started for it would have, so a message with a file waits for the exit rather than failing at the write.
  const ctx = adapterContext(rt, se, probe);
  ctx.readFiles = attachedFiles(message, ctx.pathOf);
  return execution.control.admit(rt.s.sessions[se.id] ?? se, message, ctx) !== null;
}

/**
 * Starts a begun turn in the live process: its message is written in, and what’s returned settles at the turn’s
 * result, as deliver() does. A process that turned it away since enters() asked fails the turn, and what it took
 * reopens (turnFailed).
 * @param {any} execution @param {any} session @param {any} message @param {any} ctx @returns {Promise<unknown>}
 */
export function writeInto(execution, session, message, ctx) {
  const start = execution.control.admit?.(session, message, ctx);
  if (!start) return Promise.reject(new Error('Claude Code’s running process could no longer take the message.'));
  return start();
}
