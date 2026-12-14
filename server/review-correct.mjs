// The person corrects a comment of theirs on a review after they submitted it (#858). Their answer belongs to the revision
// they saw (#123), and the agent has read the comment, so it stays as written: the correction is added after it in its
// thread, marked edited, and the agent hears it as an event that names the comment it replaces.

import { validateBlock } from '../shared/catalog.mjs';
import { boundsErrors, COMMENT_MAX, PERSON, personNext } from '../shared/review-comments.mjs';
import { httpError, refuseRetired } from './helpers.mjs';
import { changeByPerson } from './review-change.mjs';
import { tallyAfter, withWords } from './review-working.mjs';

/** The act a correction is, as the page sends it. Like a reaction’s, it can’t be a block’s own action id, which starts
 * with a letter or digit; the agent’s event names it `correct`. */
export const CORRECT = '@correct';

/**
 * Adds the person’s correction to their thread, in the review’s turn, and tells the review’s agent.
 * @param {any} rt @param {string} threadId @param {string} itemId @param {any} values  { threadId, text }
 */
export async function correctComment(rt, threadId, itemId, values) {
  const found = rt.store.pending.item(threadId, itemId);
  if (found?.kind !== 'block' || !found.valid || found.block.type !== 'review') throw httpError(409, 'Only a comment on a review can be corrected.');
  return changeByPerson(rt.apps, threadId, itemId, [values?.threadId], (it, rest) => corrected(rt, threadId, { it, rest }, values));
}

/** @param {any} rt @param {string} threadId @param {{ it: any, rest: import('./review-working.mjs').Rest }} of @param {any} values @returns {import('./review-change.mjs').Did} */
function corrected(rt, threadId, { it, rest }, values) {
  if (it.closed?.by === 'agent') throw httpError(409, `@${it.closed.handle} withdrew this review, so it takes no corrections. Say it in a message instead.`);
  if (it.deletedAgent) throw httpError(409, 'That agent isn’t in this conversation any more, so it can’t hear a correction. Say it in a message instead.');
  const text = typeof values?.text === 'string' ? values.text.trim() : '';
  if (!text) throw httpError(422, 'The correction is empty. Write what your comment should say.');
  if (text.length > COMMENT_MAX) throw httpError(422, `The correction is longer than ${COMMENT_MAX.toLocaleString('en-US')} characters. Shorten it.`);
  const threads = it.block.threads ?? [];
  const at = threads.findIndex((t) => t.id === values?.threadId);
  const thread = threads[at];
  // The comment it replaces: the person’s last in the thread, a correction of theirs included.
  const replaces = thread?.comments.findLast((c) => c.author === PERSON);
  if (!replaces) throw httpError(404, 'That isn’t a comment of yours on this review. Reload the page to see its comments as they are.');
  if (replaces.text === text) return { says: { ok: true, unchanged: true } };
  refuseRetired(rt.s.sessions[it.sessionId]);
  const now = threads.map((/** @type {any} */ t, /** @type {number} */ i) =>
    i === at ? { ...thread, comments: [...thread.comments, { author: PERSON, text, edited: true }] } : t,
  );
  refuseFull(rt, it, now, rest);
  const where = Object.fromEntries(
    ['line', 'col', 'endLine', 'endCol', 'quote', 'anchor', 'region'].filter((k) => thread[k] !== undefined).map((k) => [k, thread[k]]),
  );
  const event = {
    blockId: it.block.id,
    revision: it.revision ?? 1,
    action: 'correct',
    // An outdated thread’s place is on the revision its text went in (#2213): the event names it.
    values: { threadId: thread.id, ...where, ...(thread.outdated ? { onRevision: thread.outdated.revision } : {}), replaces: replaces.text, text },
  };
  return {
    threads: now,
    write(put) {
      put({});
      const se = rt.s.sessions[it.sessionId];
      const message = { kind: 'event', event, blockItemId: it.id };
      // As an answer reaches it (blocks.mjs, act): an entry in the agent’s inbox, pointing at the block.
      if (se) rt.delivery.send({ sessionId: se.id, threadId, source: 'answer', itemId: it.id, from: 'you', message });
      return { ok: true };
    },
  };
}

/**
 * Refuses a correction past the bounds the catalog keeps for a review (its comments per thread, its threads and their
 * text): a review past them would refuse every update its agent makes.
 * @param {any} rt @param {any} it @param {any[]} threads @param {import('./review-working.mjs').Rest} rest
 */
function refuseFull(rt, it, threads, rest) {
  const full = boundsErrors(tallyAfter(rest, it.block.threads, threads), personNext(it.handle));
  if (full.length) throw httpError(422, `Your correction wasn’t sent. ${full.join(' ')}`);
  const v = validateBlock({ ...it.block, threads: withWords(threads) }, { imageOrigins: rt.apps.config.imageOrigins });
  if (!v.ok)
    throw httpError(
      422,
      `Your correction wasn’t sent: this review can’t hold another comment. ${v.errors.join(' ')} Ask @${it.handle} to show a new review block, and comment there.`,
    );
}
