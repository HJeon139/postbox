// A command of a temporary agent’s that ended after the turn that started it (#2412; server/adapters/codex-late.mjs): its
// end is the agent’s next message, so the agent stays for it (child-waits.mjs) and can say what it was started to say.

import { QUIET } from '../shared/limits.mjs';
import { cutText } from '../shared/text-parts.mjs';

/** The most of a command’s output handed over: its end, where a check says how it went. */
const OUTPUT_MAX = 8_000;

/** The end of a text, from a whole line where there is one. @param {string} text */
export function tailOf(text) {
  if (text.length <= OUTPUT_MAX) return text;
  const tail = text.slice(-OUTPUT_MAX);
  return `[…]\n${tail.slice(tail.indexOf('\n') + 1)}`;
}

/** @typedef {{ id: string, command: string, exitCode?: number | null, output?: string, stopped?: true }} LateCommand  stopped: it never ended, and was */
/** @typedef {{ waits: () => void, ended: (c: LateCommand) => void }} LateCommands  waits: the turn is held open for its command; ended: how one ended */

/** @param {LateCommand} c */
function wordsOf({ command, exitCode, output = '', stopped }) {
  const what = `\n\nThe command: ${cutText(command, 1_000)}`;
  if (stopped)
    return `Your command was still running ${QUIET.backgroundMax / 3_600_000} hours after your turn ended, so Postbox stopped it. Give your result without it, and say it didn’t finish.${what}`;
  const printed = output.trim() ? `\n\nThe end of its output:\n\n${tailOf(output.trimEnd())}` : '\n\nIt printed nothing.';
  return `Your turn ended while your command was still running. Postbox waited for it, and it has ended. Finish your task with this, and don’t run it again.${what}\n\nExit code: ${exitCode ?? 'unknown'}${printed}`;
}

/**
 * What a turn’s adapter is given to wait for a late command and hand its end over, for a temporary agent; nothing for any
 * other, whose turn doesn’t wait. @param {any} rt @param {any} turn @returns {{ lateCommands?: LateCommands }}
 */
export function lateCommandHook(rt, turn) {
  const se = rt.store.pending.session(turn.sessionId);
  if (!rt.store.pending.persona(se?.personaId)?.child) return {};
  return {
    lateCommands: {
      // A host turn that says nothing meanwhile isn’t hung (remote/turns-stalls.mjs).
      waits: () => {
        turn.waitsForCommand = true;
      },
      ended: (c) => {
        const text = wordsOf(c);
        // Once each: a host turn read again after a restart tells its end again.
        rt.delivery.send({
          sessionId: turn.sessionId,
          threadId: turn.threadId,
          source: 'check',
          text,
          message: { kind: 'notice', text },
          retryId: `command:${c.id}`,
        });
      },
    },
  };
}
