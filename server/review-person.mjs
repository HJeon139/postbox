// The person’s review comments as threads on the block (#1143). Their answer turns each submitted comment into an
// open thread, authored PERSON, and records them as the person’s review in the item’s reviews, so a revision keeps
// them as it keeps a reviewer’s (review-update.mjs).

import { validateBlock } from '../shared/catalog.mjs';
import { ADDRESSED, boundsErrors, OUTDATED, PERSON, personNext, tallyOf } from '../shared/review-comments.mjs';
import { isEarlyPart } from '../shared/review-parts.mjs';
import { othersThreads, withEntry } from '../shared/review-states.mjs';
import { httpError } from './helpers.mjs';
import { ownedAuthors } from './review-authors.mjs';
import { repliedIn } from './review-reopen.mjs';
import { regionIn, tallyAfter, withWords } from './review-working.mjs';

/**
 * The block with the person’s comments added, each a thread of its own, or a reply in the thread it names; the
 * review that records them; and the comments as the agent hears them, each with its threadId. Ids are
 * you-<revision>-<n>, past any the block already has, so no round collides with another. null with no comments.
 * @param {any} it  the review’s item @param {any} values  the answer’s, checked by buildEvent @param {number} revision
 * @param {{ rest: import('./review-working.mjs').Rest, personId?: string | null }} by  personId: who sent it
 */
export function personReview(it, values, revision, { rest, personId }) {
  const given = Array.isArray(values?.comments) ? values.comments : [];
  if (!given.length) return null;
  const threads = [...(it.block.threads ?? [])];
  const made = new Set();
  let n = 0;
  const comments = given.map(({ text, threadId, ...given1 }) => {
    const anchor = given1.region ? { ...given1, anchor: regionIn(given1, rest, threads) } : given1;
    const k = threadId === undefined ? -1 : threads.findIndex((t) => t.id === threadId);
    if (k > -1) {
      threads[k] = repliedIn(threads[k], { author: PERSON, text }, it.block.content);
      made.add(threadId);
      return { ...anchor, threadId, text };
    }
    let id = `you-${revision}-${++n}`;
    while (rest.has(id)) id = `you-${revision}-${++n}`;
    threads.push({ id, status: 'open', ...anchor, comments: [{ author: PERSON, text }] });
    made.add(id);
    return { ...anchor, text, threadId: id };
  });
  return {
    block: { ...it.block, threads },
    // A part before a send’s last says no verdict: the last says the send’s, once (#2217).
    reviews: withEntry(it, {
      ...personEntry(personId),
      ...(values.verdict && !isEarlyPart(values) ? { verdict: values.verdict } : {}),
      revision,
      threads: [...made],
    }),
    values: { ...values, comments },
  };
}

/** The start of an entry of the person’s among the reviews: which of them, where Postbox knows. @param {string | null} [personId] */
const personEntry = (personId) => ({ person: true, ...(personId ? { personId } : {}) });

/**
 * An answered review stored before #1143 holds the person’s comments only in its answer: the item as it would be
 * had the answer made them threads, so its first update keeps them. The item as it is when there’s nothing to make.
 * @param {any} it  the block item
 */
export function answerThreads(it) {
  const a = it.answer;
  if (it.block.type !== 'review' || !it.answered || a?.action !== 'submit' || !a.values?.comments?.length) return it;
  const revision = a.revision ?? 1;
  if ((it.reviews ?? []).some((r) => r.person && r.revision === revision)) return it;
  const had = it.block.threads ?? [];
  const ids = new Set(had.map((t) => t.id));
  const made = personReview(it, a.values, revision, { rest: { tally: tallyOf(had), has: (id) => ids.has(id), regions: [] } });
  return made ? { ...it, block: made.block, reviews: made.reviews } : it;
}

/** An inline review as its rules read it: an old answer’s comments are threads, and every author is who the rule since #1143 says. @param {any} it  the block item */
export const inlineReview = (it) => (it.block?.type === 'review' ? answerThreads(ownedAuthors(it)) : it);

/**
 * The submitted comment that replies in a thread the review doesn’t have, which only a hand-built answer sends, or
 * undefined. Only a submit is checked: an answer from before #1143 becomes threads as it is (answerThreads).
 * @param {any} it  the review’s item @param {any} values  the answer’s
 */
function strayReply(it, values) {
  const ids = new Set((it.block.threads ?? []).map((t) => t.id));
  return (Array.isArray(values?.comments) ? values.comments : []).find((c) => c.threadId !== undefined && !ids.has(c.threadId));
}

/**
 * The threads the person’s Approve resolves (designs/review-experience.md, decision 1): theirs that the review’s agent
 * addressed, but for any they reply in as they approve. Only those their page showed as addressed, with as many comments
 * as it showed: one its agent addressed, or wrote in, a moment before the press isn’t settled unread. Nor is one of
 * another person’s request for changes that stands. A page from before it sent them settles none.
 * @param {any} it  the review’s item @param {any} values  the answer’s @param {{ personId?: string | null, settles?: any }} by @returns {string[]}
 */
function settledByApproval(it, values, { personId, settles }) {
  if (values?.verdict !== 'approve' || !Array.isArray(settles)) return [];
  const shown = new Map(settles.map((/** @type {any} */ s) => [s?.id, s?.comments]));
  const said = new Set((Array.isArray(values.comments) ? values.comments : []).map((c) => c.threadId));
  const others = othersThreads(it, personId);
  return (it.block.threads ?? [])
    .filter((t) => t.status === ADDRESSED && t.comments[0]?.author === PERSON && shown.get(t.id) === t.comments.length && !said.has(t.id) && !others.has(t.id))
    .map((t) => t.id);
}

/**
 * What the person’s answer to a review writes beside it (#1143): the block with their comments as threads, and the
 * reviews that record them with its verdict (standing, shared/review-states.mjs), checked as a whole, with what an
 * approval resolves; and the event the agent hears, each comment with its threadId. A reply
 * in a thread it doesn’t have, or past the block’s bounds, it’s refused, and nothing is written.
 * @param {any} apps @param {any} it  the review’s item, with the threads the answer names @param {any} event  the answer’s, from buildEvent @param {number} revision
 * @param {{ rest: import('./review-working.mjs').Rest, personId?: string | null, settles?: any }} by  who sent it; settles: { id, comments } for each comment their page showed as addressed
 */
export function personAnswer(apps, it, event, revision, by) {
  const stray = strayReply(it, event.values);
  if (stray)
    throw httpError(422, `Your review wasn’t sent: it replies in thread “${stray.threadId}”, which this review doesn’t have. Reload the page and reply again.`);
  const resolved = settledByApproval(it, event.values, by);
  const said = personReview(it, event.values, revision, by);
  const alone = { ...personEntry(by.personId), verdict: event.values.verdict, revision, threads: [] };
  if (!said && !resolved.length) return { patch: { reviews: withEntry(it, alone) }, event };
  const made = said ?? { block: it.block, reviews: withEntry(it, alone), values: event.values };
  const threads = made.block.threads.map((/** @type {any} */ t) => (resolved.includes(t.id) ? { ...t, status: 'resolved' } : t));
  // Past its bounds, said as what the person can do: resolve threads, or ask its agent to show a new block.
  const full = boundsErrors(tallyAfter(by.rest, it.block.threads ?? [], threads), personNext(it.handle));
  if (full.length) throw httpError(422, `Your review wasn’t sent. ${full.join(' ')}`);
  const v = validateBlock({ ...made.block, threads: withWords(threads) }, { imageOrigins: apps.config.imageOrigins });
  if (!v.ok)
    throw httpError(
      422,
      `Your review wasn’t sent: this block can’t hold its comments. ${v.errors.join(' ')} Ask @${it.handle} to show a new review block with the text so far, and comment there.`,
    );
  const values = resolved.length ? { ...made.values, resolved } : made.values;
  return { patch: { block: { ...made.block, threads }, reviews: made.reviews }, event: { ...event, values } };
}

/**
 * An agent’s review, as sent, without the records of where a thread’s text went, which only Postbox writes (#2213):
 * one an agent sends is an echo, or made up, and is never an error. Anything else as it is, for validateBlock to refuse. @param {any} block
 */
export function withoutRecords(block) {
  if (block?.type !== 'review' || !Array.isArray(block.threads)) return block;
  const threads = block.threads.map((/** @type {any} */ t) => {
    if (!t || typeof t !== 'object' || !Object.hasOwn(t, 'outdated')) return t;
    const { outdated: _o, ...rest } = t;
    return rest;
  });
  return { ...block, threads };
}

/**
 * A new review’s threads: none is outdated, since no text of it has gone (#2213), and one sent as addressed is resolved,
 * since its author settles its own. @param {any} block  validated
 */
export function noneOutdated(block) {
  if (!block.threads?.length) return block;
  const statuses = /** @type {Record<string, string>} */ ({ [OUTDATED]: 'open', [ADDRESSED]: 'resolved' });
  return { ...block, threads: block.threads.map((/** @type {any} */ t) => ({ ...t, status: statuses[t.status] ?? t.status })) };
}
