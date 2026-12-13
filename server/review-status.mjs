// The person resolves or reopens a thread on a review (#2215), any thread, whoever started it, as they would on a pull
// request. It’s written in place, answers nothing and is no revision. The review’s agent hears it with its next turn, as
// a notice that wakes no one, and until it has, its updates keep the person’s status (unreadStatuses;
// designs/review-experience.md, “The person takes part like any reviewer”, decision 7).

import { ADDRESSED, OUTDATED, personNext, threadsError } from '../shared/review-comments.mjs';
import { httpError, refuseRetired } from './helpers.mjs';
import { reopened } from './review-reopen.mjs';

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
  if (thread.status === OUTDATED) throw httpError(409, 'That thread’s text is gone from the draft, so it stays as it is. Reply in it to open it again.');
  if (thread.status === status) return { ok: true, unchanged: true };
  refuseRetired(rt.s.sessions[it.sessionId]);
  // Resolved with its text gone, it opens as a reply opens it: back on its quote, or with its old text.
  const set = status === 'open' ? reopened(thread, it.block.content) : { ...thread, status };
  const next = threads.map((t) => (t === thread ? set : t));
  // A reopen past the open threads a review holds would refuse its agent’s every update.
  const full = [];
  threadsError(next, full, personNext(it.handle));
  if (full.length) throw httpError(422, `That thread wasn’t reopened. ${full.join(' ')}`);
  rt.threads.patchItem(threadId, itemId, { block: { ...it.block, threads: next } });
  // It wakes no one: it rides the author’s next turn, whatever starts it, as a notice delivered then, never dropped or
  // merged into anything else (the owner’s ruling of 11 December 2026; designs/rooms-at-scale.md, “What an entry is”).
  const se = rt.s.sessions[it.sessionId];
  const text = `[Postbox] The person ${status === 'resolved' ? 'resolved' : 'reopened'} ${thread.id} on your review “${it.block.id}” (revision ${it.revision ?? 1}).`;
  const about = { itemId, threadId: thread.id, status };
  if (se) rt.delivery.send({ sessionId: se.id, threadId, source: 'notice', text, about }, { wake: false });
  return { ok: true };
}

/** The notices of a review’s statuses its agent hasn’t read. @param {any} apps @param {string} sessionId @param {string} itemId */
const unreadNotices = (apps, sessionId, itemId) => apps.delivery.ungiven(sessionId).filter((/** @type {any} */ e) => e.about?.itemId === itemId);

/**
 * Someone changed a thread’s status since the person set it, unread: what they set is past, though its notice still
 * tells the agent of it, and stays so if the thread comes to read the same again. @param {any} apps
 * @param {any} it  the review’s item, as just written
 */
export function settlePast(apps, it) {
  const now = new Map((it.block.threads ?? []).map((/** @type {any} */ t) => [t.id, t.status]));
  for (const e of unreadNotices(apps, it.sessionId, it.id))
    if (!e.about.past && now.get(e.about.threadId) !== e.about.status) apps.delivery.patch(e, { about: { ...e.about, past: true } });
}

/**
 * The statuses the person set on a review’s threads that its agent hasn’t read yet (unreadNotices): threadId → status,
 * the newest last, or null once it’s past (settlePast).
 * @param {any} apps @param {string} sessionId @param {any} it  the review’s item
 * @returns {Map<string, string | null>}
 */
export function unreadStatuses(apps, sessionId, it) {
  /** @type {Map<string, string | null>} */
  const out = new Map();
  for (const e of unreadNotices(apps, sessionId, it.id)) out.set(e.about.threadId, e.about.past ? null : e.about.status);
  return out;
}

/**
 * The threads a reviewer opened again that its review’s agent hasn’t read of yet, by name or by a reply, as its review’s
 * event names them (openedAgain, review-reopen.mjs): threadId → who, for each still open.
 * @param {any} apps @param {string} sessionId  the agent’s @param {any} it  the review’s item @returns {Map<string, string>}
 */
export function unreadReopens(apps, sessionId, it) {
  const open = new Set((it.block.threads ?? []).filter((/** @type {any} */ t) => t.status === 'open').map((/** @type {any} */ t) => t.id));
  /** @type {Map<string, string>} */
  const out = new Map();
  for (const e of apps.delivery.ungiven(sessionId))
    if (e.source === 'review' && e.itemId === it.id) for (const id of e.message?.event?.values?.reopened ?? []) if (open.has(id)) out.set(id, e.from);
  return out;
}

/**
 * An update’s threads with those a reviewer opened again, unread, still open (unreadReopens): the update was made from a
 * copy read before, and would address each again and ask its reviewer once more. And what the agent is told of it.
 * @param {any} block  the update, its threads kept @param {Map<string, string>} reopens
 */
export function keptReopens(block, reopens) {
  const kept = (block.threads ?? []).filter((/** @type {any} */ t) => reopens.has(t.id) && t.status === ADDRESSED).map((/** @type {any} */ t) => t.id);
  if (!kept.length) return { block, note: '' };
  const threads = block.threads.map((/** @type {any} */ t) => (kept.includes(t.id) ? { ...t, status: 'open' } : t));
  const said = kept.map(
    (/** @type {string} */ id) => ` @${reopens.get(id)} reopened ${id}, which you haven’t read yet, so it stays open; you’ll hear of it in your next turn.`,
  );
  return { block: { ...block, threads }, note: said.join('') };
}
