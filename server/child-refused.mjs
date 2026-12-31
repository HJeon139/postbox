// What a temporary agent’s parent hears when the child’s turn ended at a refused step and it said nothing (#2889): the
// step and the refusal’s detail, which Postbox recorded on the step, so the parent needn’t read the host’s log.

import { clip } from './helpers.mjs';

/**
 * The child’s last step when it was refused and its turn ended there, as a line for the parent; '' otherwise. A turn that
 * was stopped, or that failed for another reason, didn’t end at it: only an empty reply’s failure keeps a raw ending
 * (empty-reply.mjs).
 * @param {any} rt @param {any} se @param {any} child
 */
export function refusedLast(rt, se, child) {
  const own = rt.store.pending.items(child.topicId).filter((/** @type {any} */ i) => i.kind === 'agent' && i.sessionId === se.id);
  // Its last turn’s steps: a refusal an earlier turn ended on isn’t how this one ended.
  const end = own.at(-1);
  if (end?.status === 'stopped' || (end?.error && !end.rawEnding)) return '';
  const last = end?.turnId;
  const step = own.findLast((/** @type {any} */ i) => i.turnId === last && i.activity?.steps?.length)?.activity.steps.at(-1);
  if (step?.state !== 'denied') return '';
  const detail = step.detail ? ` ${clip(step.detail, 400)}` : '';
  return `\n\nIts turn ended at a refused step: “${clip(step.label, 120)}”.${detail}`;
}
