// What a temporary agent’s parent hears when the child’s turn ended at a refused step and it said nothing (#2889): the
// step and the refusal’s detail, which Postbox recorded on the step, so the parent needn’t read the host’s log.

import { clip } from './harness-tools.mjs'; // on one line, with no Markdown taken out: a command keeps its underscores

/** The steps the Antigravity adapter adds as a turn ends, about the turn: not something the agent did after the refusal. */
const NOTES = new Set(['agy-retried', 'agy-error']);

/**
 * The child’s last step when it was refused and its turn ended there, as a line for the parent; '' otherwise. A turn that
 * was stopped, or that failed for another reason, didn’t end at it: only an empty reply’s failure keeps a raw ending
 * (empty-reply.mjs). Nor did one that wrote an answer. Its last turn alone counts, in whichever thread of the conversation that ran.
 * @param {any} rt @param {any} se
 */
export function refusedLast(rt, se) {
  const own = rt.threads
    .conversationThreads(se.threadId)
    .flatMap((/** @type {string} */ id) => (se.lastTurnId ? rt.store.pending.turnItems(id, se.lastTurnId) : []))
    .filter((/** @type {any} */ i) => i.kind === 'agent' && i.sessionId === se.id);
  const end = own.at(-1);
  if (end?.status === 'stopped' || (end?.error && !end.rawEnding) || own.some((/** @type {any} */ i) => i.text?.trim())) return '';
  const steps = own.findLast((/** @type {any} */ i) => i.activity?.steps?.length)?.activity.steps ?? [];
  const step = steps.findLast((/** @type {any} */ s) => s.kind !== 'thought' && !NOTES.has(s.id));
  if (step?.state !== 'denied') return '';
  const detail = step.detail ? ` ${clip(step.detail, 400)}` : '';
  return `\n\nIts turn ended at a refused step: “${clip(step.label, 120)}”.${detail}`;
}
