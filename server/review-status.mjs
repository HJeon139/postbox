// The person resolves or reopens a thread on a review (#2215), any thread, whoever started it, as they would on a pull
// request. It’s written in place, answers nothing and is no revision, and the review’s agent hears it as an event,
// through its inbox as an answer does (designs/review-experience.md, “The person takes part like any reviewer”).

import { OUTDATED } from '../shared/review-comments.mjs';
import { httpError, refuseRetired } from './helpers.mjs';

/** The act a resolve or reopen is, as the page sends it: like a correction’s, it can’t be a block’s own action id. */
export const STATUS = '@status';

/** What the agent hears for each status the person sets. */
const ACTIONS = { resolved: 'resolve', open: 'reopen' };

/**
 * Sets a review thread’s status to the person’s, and tells the review’s agent.
 * @param {any} rt @param {string} threadId @param {string} itemId @param {any} values  { threadId, status: resolved | open }
 */
export function setThreadStatus(rt, threadId, itemId, values) {
  const it = rt.store.pending.item(threadId, itemId);
  if (it?.kind !== 'block' || !it.valid || it.block.type !== 'review') throw httpError(409, 'Only a thread on a review can be resolved or reopened.');
  if (it.closed) throw httpError(409, 'This review is closed, so its threads stay as they are.');
  const status = values?.status;
  if (!Object.hasOwn(ACTIONS, status)) throw httpError(422, 'A thread’s status is “resolved” or “open”.');
  const threads = it.block.threads ?? [];
  const thread = threads.find((t) => t.id === values?.threadId);
  if (!thread) throw httpError(404, 'That isn’t a thread on this review. Reload the page to see its threads as they are.');
  if (thread.status === OUTDATED) throw httpError(409, 'That thread’s text is gone from the draft, so it stays outdated.');
  if (thread.status === status) return { ok: true, unchanged: true };
  refuseRetired(rt.s.sessions[it.sessionId]);
  rt.threads.patchItem(threadId, itemId, { block: { ...it.block, threads: threads.map((t) => (t === thread ? { ...t, status } : t)) } });
  const event = { blockId: it.block.id, revision: it.revision ?? 1, action: ACTIONS[status], values: { threadId: thread.id } };
  const se = rt.s.sessions[it.sessionId];
  if (se) rt.delivery.send({ sessionId: se.id, threadId, source: 'answer', itemId, from: 'you', message: { kind: 'event', event, blockItemId: itemId } });
  return { ok: true };
}
