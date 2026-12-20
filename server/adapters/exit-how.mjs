// How a harness’s process ended, in words, and what it was running if a signal ended it (#2532). A process a signal
// ends has no exit code, so every adapter says it from here, and a failed turn adds the calls still open, which the
// turn keeps for every harness (turn-work.mjs). A parent told only “exited with code null” made up the rest.

import { clip } from '../harness-tools.mjs';

/** @param {number | null} code @param {string | null} [signal] */
export function exitHow(code, signal) {
  if (signal) return `was ended by ${signal}`;
  return code === null ? 'ended without saying how' : `exited with code ${code}`;
}

/** Marks an error whose words say a signal ended the process. @param {Error} error @param {string | null} [signal] */
export function withSignal(error, signal) {
  if (signal) Object.assign(error, { endSignal: signal });
  return error;
}

/**
 * A failed turn’s words, with the calls that were still open when a signal ended its process, the newest first. They go
 * right after the signal, since a parent hears only the start of a long reason (child-close.mjs).
 * @param {string} message @param {any} error @param {any} turn
 */
export function whileRunning(message, error, turn) {
  if (!error.endSignal) return message;
  const how = exitHow(null, error.endSignal);
  const open = [...(turn.seenCalls?.values() ?? [])].filter((c) => c.state !== 'answered').reverse();
  if (!open.length) return message;
  const names = open.map((c) => (c.name === 'Bash' && c.input?.command ? `the command “${clip(c.input.command, 120)}”` : `the ${c.name} tool`));
  return message.replace(how, () => `${how} while running ${clip(names.join(' and '), 160)}`);
}
