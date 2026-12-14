// The person resolves or reopens a thread on a review (#2215), any thread, whoever started it, as they would on a pull
// request. It’s written in place, answers nothing and is no revision. The review’s agent hears it with its next turn, as
// a notice that wakes no one, and until it has, its updates keep the person’s status (unreadOn;
// designs/review-experience.md, “The person takes part like any reviewer”, decision 7).

import { boundsErrors, OUTDATED, PERSON, personNext } from '../shared/review-comments.mjs';
import { httpError, refuseRetired } from './helpers.mjs';
import { changeByPerson } from './review-change.mjs';
import { reopened } from './review-reopen.mjs';
import { tallyAfter } from './review-working.mjs';

/** The act a resolve or reopen is, as the page sends it: like a correction’s, it can’t be a block’s own action id. */
export const STATUS = '@status';

/** What the agent hears for each status the person sets. */
const ACTIONS = { resolved: 'resolve', open: 'reopen' };

/**
 * Sets a review thread’s status to the person’s, in the review’s turn, and tells the review’s agent.
 * @param {any} rt @param {string} threadId @param {string} itemId @param {any} values  { threadId, status: resolved | open }
 */
export async function setThreadStatus(rt, threadId, itemId, values) {
  const found = rt.store.pending.item(threadId, itemId);
  if (found?.kind !== 'block' || !found.valid || found.block.type !== 'review') throw httpError(409, 'Only a thread on a review can be resolved or reopened.');
  return changeByPerson(rt.apps, threadId, itemId, [values?.threadId], (it, rest) => settled(rt, threadId, { it, rest }, values));
}

/** @param {any} rt @param {string} threadId @param {{ it: any, rest: import('./review-working.mjs').Rest }} of @param {any} values @returns {import('./review-change.mjs').Did} */
function settled(rt, threadId, { it, rest }, values) {
  if (it.closed) throw httpError(409, 'This review is closed, so its threads stay as they are.');
  const status = values?.status;
  if (!Object.hasOwn(ACTIONS, status)) throw httpError(422, 'A thread’s status is “resolved” or “open”.');
  const threads = it.block.threads ?? [];
  const thread = threads.find((t) => t.id === values?.threadId);
  if (!thread) throw httpError(404, 'That isn’t a thread on this review. Reload the page to see its threads as they are.');
  if (thread.status === OUTDATED) throw httpError(409, 'That thread’s text is gone from the draft, so it stays as it is. Reply in it to open it again.');
  if (thread.status === status) return { says: { ok: true, unchanged: true } };
  refuseRetired(rt.s.sessions[it.sessionId]);
  // Resolved with its text gone, it opens as a reply opens it: back on its quote, or with its old text.
  const set = status === 'open' ? reopened(thread, it.block.content) : { ...thread, status };
  const next = threads.map((t) => (t === thread ? set : t));
  // A reopen past the open threads a review holds would refuse its agent’s every update.
  const full = boundsErrors(tallyAfter(rest, threads, next), personNext(it.handle));
  if (full.length) throw httpError(422, `That thread wasn’t reopened. ${full.join(' ')}`);
  // It wakes no one: it rides the author’s next turn, whatever starts it, as a notice delivered then, never dropped or
  // merged into anything else (the owner’s ruling of 11 December 2026; designs/rooms-at-scale.md, “What an entry is”).
  const text = `[Postbox] The person ${status === 'resolved' ? 'resolved' : 'reopened'} ${thread.id} on your review “${it.block.id}” (revision ${it.revision ?? 1}).`;
  const about = { itemId: it.id, threadId: thread.id, status };
  return {
    threads: next,
    write(put) {
      put({});
      const se = rt.s.sessions[it.sessionId];
      if (se) rt.delivery.send({ sessionId: se.id, threadId, source: 'notice', text, about }, { wake: false });
      return { ok: true };
    },
  };
}

/** The notices of a review’s statuses its agent hasn’t read. @param {any} apps @param {string} sessionId @param {string} itemId */
const unreadNotices = (apps, sessionId, itemId) => apps.delivery.ungiven(sessionId).filter((/** @type {any} */ e) => e.about?.itemId === itemId);

/**
 * Someone changed a thread’s status since the person set it, unread: what they set is past, though its notice still
 * tells the agent of it, and stays so if the thread comes to read the same again. @param {any} apps
 * @param {any} it  the review’s item, with the threads the write may have changed: any other has finished
 */
export function settlePast(apps, it) {
  const now = new Map((it.block.threads ?? []).map((/** @type {any} */ t) => [t.id, t.status]));
  for (const e of unreadNotices(apps, it.sessionId, it.id))
    if (!e.about.past && (now.get(e.about.threadId) ?? 'resolved') !== e.about.status) apps.delivery.patch(e, { about: { ...e.about, past: true } });
}

/**
 * The changes of status on a review’s threads that its agent hasn’t read (designs/architecture/review-updates.md, “What
 * an entry does”): the person’s Resolve and Reopen, and a reviewer’s opening one again, by name or by a reply, as its
 * event names them (openedAgain, review-reopen.mjs). Only the newest on a thread counts, and one that’s past none, so
 * what the person set earlier doesn’t come back. @param {any} apps @param {string} sessionId  the agent’s
 * @param {any} it  the review’s item @returns {Map<string, { status: string, by: string }>}  by: PERSON, or an agent’s handle
 */
export function unreadOn(apps, sessionId, it) {
  /** @type {Map<string, { status: string, by: string }>} */
  const out = new Map();
  for (const e of apps.delivery.ungiven(sessionId)) {
    if (e.source === 'review' && e.itemId === it.id) {
      const { reopened = [], resolved = [] } = e.message?.event?.values ?? {};
      for (const id of reopened) out.set(id, { status: 'open', by: e.from });
      for (const id of resolved) out.delete(id);
    } else if (e.about?.itemId === it.id) {
      if (e.about.past) out.delete(e.about.threadId);
      else out.set(e.about.threadId, { status: e.about.status, by: PERSON });
    }
  }
  return out;
}
