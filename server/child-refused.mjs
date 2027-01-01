// What a temporary agent’s parent hears when the child’s turn ended with a refused step and it said nothing (#2889): the
// step and the refusal’s detail, which Postbox recorded on the step, so the parent needn’t read the host’s log. agy runs
// the rest of the model’s calls after a refused one before it ends the turn, so the refusal needn’t be last (#2914).

import { clip } from './harness-tools.mjs'; // on one line, with no Markdown taken out: a command keeps its underscores

/** The steps the Antigravity adapter adds as a turn ends, about the turn: not something the agent did after the refusal. */
const NOTES = new Set(['agy-retried', 'agy-error']);

/** A step that failed, with what it was given and why, for the parent. @param {any} s */
const failedStep = (s) => `“${clip(s.label, 120)}”${s.input ? ` (${clip(s.input, 200)})` : ''} failed${s.detail ? `: ${clip(s.detail, 200)}` : ''}`;

/**
 * The child’s last refused step, with the steps that failed after it (such as a read of a file that isn’t there), as
 * lines for the parent, when its turn ended with nothing said; '' otherwise. A turn that was stopped, or that failed for
 * another reason, didn’t end at it: only an empty reply’s failure keeps a raw ending (empty-reply.mjs). Nor did one that
 * wrote an answer. Its last turn alone counts, in whichever thread of the conversation that ran.
 * @param {any} rt @param {any} se
 */
export function refusedStep(rt, se) {
  const own = rt.threads
    .conversationThreads(se.threadId)
    .flatMap((/** @type {string} */ id) => (se.lastTurnId ? rt.store.pending.turnItems(id, se.lastTurnId) : []))
    .filter((/** @type {any} */ i) => i.kind === 'agent' && i.sessionId === se.id);
  const end = own.at(-1);
  if (end?.status === 'stopped' || (end?.error && !end.rawEnding) || own.some((/** @type {any} */ i) => i.text?.trim())) return '';
  const all = own.findLast((/** @type {any} */ i) => i.activity?.steps?.length)?.activity.steps ?? [];
  const steps = all.filter((/** @type {any} */ s) => s.kind !== 'thought' && !NOTES.has(s.id));
  const at = steps.findLastIndex((/** @type {any} */ s) => s.state === 'denied');
  if (at < 0) return '';
  const step = steps[at];
  const detail = step.detail ? ` ${clip(step.detail, 400)}` : '';
  const failed = steps
    .slice(at + 1)
    .filter((/** @type {any} */ s) => s.state === 'failed')
    .slice(0, 3)
    .map(failedStep);
  const after = failed.length ? `\n\nAfter it, ${failed.join('; ')}.` : '';
  return `\n\nIts turn ended after a refused step: “${clip(step.label, 120)}”.${detail}${after}`;
}
