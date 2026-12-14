// The person’s review comments as threads on the block (#1143). Their answer turns each submitted comment into an
// open thread, authored PERSON, and records them as the person’s review in the item’s reviews, so a revision keeps
// them as it keeps a reviewer’s (keepReviewThreads). An update may add comments only as the block’s own agent: only
// the answer writes the person’s, and only review_block another agent’s.

import { validateBlock } from '../shared/catalog.mjs';
import { ADDRESSED, hasLeft, OUTDATED, PERSON, personNext, startedBy, threadsError } from '../shared/review-comments.mjs';
import { regionAnchor } from '../shared/review-regions.mjs';
import { othersThreads, withEntry } from '../shared/review-states.mjs';
import { httpError } from './helpers.mjs';
import { ownedAuthors } from './review-authors.mjs';
import { keepReviewThreads } from './review-comments.mjs';
import { repliedIn } from './review-reopen.mjs';
import { keptReopens } from './review-status.mjs';

/**
 * The block with the person’s comments added, each a thread of its own, or a reply in the thread it names; the
 * review that records them; and the comments as the agent hears them, each with its threadId. Ids are
 * you-<revision>-<n>, past any the block already has, so no round collides with another. null with no comments.
 * @param {any} it  the review’s item @param {any} values  the answer’s, checked by buildEvent @param {number} revision
 * @param {string | null} [personId]  who sent it
 */
export function personReview(it, values, revision, personId) {
  const given = Array.isArray(values?.comments) ? values.comments : [];
  if (!given.length) return null;
  const threads = [...(it.block.threads ?? [])];
  const ids = new Set(threads.map((t) => t.id));
  const made = new Set();
  let n = 0;
  const comments = given.map(({ text, threadId, ...given1 }) => {
    const anchor = given1.region ? { ...given1, anchor: regionAnchor(given1, threads) } : given1;
    const k = threadId === undefined ? -1 : threads.findIndex((t) => t.id === threadId);
    if (k > -1) {
      threads[k] = repliedIn(threads[k], { author: PERSON, text }, it.block.content);
      made.add(threadId);
      return { ...anchor, threadId, text };
    }
    let id = `you-${revision}-${++n}`;
    while (ids.has(id)) id = `you-${revision}-${++n}`;
    ids.add(id);
    threads.push({ id, status: 'open', ...anchor, comments: [{ author: PERSON, text }] });
    made.add(id);
    return { ...anchor, text, threadId: id };
  });
  return {
    block: { ...it.block, threads },
    reviews: withEntry(it, { ...personEntry(personId), ...(values.verdict ? { verdict: values.verdict } : {}), revision, threads: [...made] }),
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
  const made = personReview(it, a.values, revision);
  return made ? { ...it, block: made.block, reviews: made.reviews } : it;
}

/**
 * The update’s threads with every comment it adds in anyone’s name but the block’s agent’s left out (#1143): in a
 * new thread, or added to one it has. A comment already stored keeps its text and author, under whatever name it was
 * sent back (#1208). dropped says how many went, for the agent’s reply.
 * @param {any} existing  the block item as it was @param {any} block  the update, validated
 */
export function ownComments(existing, block) {
  if (!Array.isArray(block.threads)) return { block, dropped: 0 };
  const own = `@${existing.handle}`;
  const stored = new Map((existing.block.threads ?? []).map((t) => [t.id, t]));
  const key = (c) => JSON.stringify([c.author, c.text]);
  let dropped = 0;
  const threads = [];
  for (const t of block.threads) {
    const had = stored.get(t.id)?.comments ?? [];
    const said = new Map();
    for (const c of had) said.set(key(c), (said.get(key(c)) ?? 0) + 1);
    const take = (c) => {
      const n = said.get(key(c)) ?? 0;
      if (n) said.set(key(c), n - 1);
      return n > 0;
    };
    const comments = [];
    for (const c of t.comments) {
      // A stored comment sent back under another name (#1208) is that stored comment, as it was; any other goes.
      const echoed = take(c) || c.author === own ? c : had.find((h) => h.text === c.text && take(h));
      if (echoed) comments.push(echoed);
      else dropped++;
    }
    // A thread it has keeps what it held, so its status still changes; a new one with nothing left goes.
    const kept = comments.length ? comments : stored.get(t.id)?.comments;
    if (kept) threads.push({ ...t, comments: kept });
  }
  return { block: { ...block, threads }, dropped };
}

/** What the agent is told of comments ownComments left out. @param {number} n @param {string} handle */
export function droppedText(n, handle) {
  if (!n) return '';
  let what = `${n} comments in another name weren’t`;
  if (n === 1) what = '1 comment in another name wasn’t';
  return ` ${what} added: update_block adds comments only as @${handle}. The person’s come from their answer, and another agent’s from review_block.`;
}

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
 * approval resolves; and the event the agent hears, each comment with its threadId. null when it isn’t a review. A reply
 * in a thread it doesn’t have, or past the block’s bounds, it’s refused, and nothing is written.
 * @param {any} apps @param {any} given  the review’s item @param {any} event  the answer’s, from buildEvent @param {number} revision
 * @param {{ personId?: string | null, settles?: any }} [by]  who sent it; settles: { id, comments } for each comment their page showed as addressed
 */
export function personAnswer(apps, given, event, revision, by = {}) {
  if (given.block.type !== 'review') return null;
  const it = ownedAuthors(given);
  const stray = strayReply(it, event.values);
  if (stray)
    throw httpError(422, `Your review wasn’t sent: it replies in thread “${stray.threadId}”, which this review doesn’t have. Reload the page and reply again.`);
  const resolved = settledByApproval(it, event.values, by);
  const said = personReview(it, event.values, revision, by.personId);
  const alone = { ...personEntry(by.personId), verdict: event.values.verdict, revision, threads: [] };
  if (!said && !resolved.length) return { patch: { reviews: withEntry(it, alone) }, event };
  const made = said ?? { block: it.block, reviews: withEntry(it, alone), values: event.values };
  const threads = made.block.threads.map((/** @type {any} */ t) => (resolved.includes(t.id) ? { ...t, status: 'resolved' } : t));
  // Past its bounds, said as what the person can do: resolve threads, or ask its agent to show a new block.
  const full = [];
  threadsError(threads, full, personNext(it.handle));
  if (full.length) throw httpError(422, `Your review wasn’t sent. ${full.join(' ')}`);
  const v = validateBlock({ ...made.block, threads }, { imageOrigins: apps.config.imageOrigins });
  if (!v.ok)
    throw httpError(
      422,
      `Your review wasn’t sent: this block can’t hold its comments. ${v.errors.join(' ')} Ask @${it.handle} to show a new review block with the text so far, and comment there.`,
    );
  const values = resolved.length ? { ...made.values, resolved } : made.values;
  return { patch: { block: v.block, reviews: made.reviews }, event: { ...event, values } };
}

/**
 * An agent’s review, as sent, without the records of where a thread’s text went, which only Postbox writes (#2213):
 * one an agent sends is an echo, or made up, and is never an error. A thread it calls outdated is open unless
 * Postbox stored it so (readBack). Anything else as it is, for validateBlock to refuse. @param {any} block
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

/** A new review’s threads: none is outdated, since no text of it has gone (#2213). @param {any} block  validated */
export const noneOutdated = (block) => readBack({ block: {} }, block);

/**
 * An update’s threads with what only Postbox says of each (#2213): one whose text went keeps its place, status and
 * record as stored (its status until a reply reopens it, #2216), whatever was sent and whoever started it; any other sent as “outdated” keeps its stored status,
 * and a new one is open.
 * @param {any} existing  the block item as it was @param {any} block  the update, without records
 */
function readBack(existing, block) {
  if (!block.threads?.length) return block;
  const stored = new Map((existing.block.threads ?? []).map((/** @type {any} */ t) => [t.id, t]));
  const threads = block.threads.map((/** @type {any} */ t) => {
    const was = stored.get(t.id);
    // Whether the status sent counts is keepReviewThreads’ to say: it does once a reply reopened the thread.
    if (was?.outdated) return { ...was, status: t.status === OUTDATED ? was.status : t.status, comments: t.comments };
    if (t.status === OUTDATED) return { ...t, status: was && was.status !== OUTDATED ? was.status : 'open' };
    // One its author started is settled by its author, so addressed, which waits on a thread’s starter, is resolved.
    return t.status === ADDRESSED && (!was || startedBy(was, existing.handle)) ? { ...t, status: 'resolved' } : t;
  });
  return { ...block, threads };
}

/**
 * What the agent is told of threads it sent resolved that are outdated, their text gone with this revision or before,
 * so it doesn’t send them again. @param {any} sent  the update @param {any} kept  the review it makes
 */
function goneText(sent, kept) {
  const resolves = new Set((sent.threads ?? []).filter((/** @type {any} */ t) => t.status === 'resolved').map((/** @type {any} */ t) => t.id));
  return (kept.threads ?? [])
    .filter((/** @type {any} */ t) => t.status === OUTDATED && resolves.has(t.id))
    .map((/** @type {any} */ t) => ` ${t.id} is outdated: its text is gone from the draft, so it wasn’t resolved, and nothing more is needed.`)
    .join('');
}

/**
 * What the agent is told of its own resolved threads that it sent open with no reply: they stay resolved (settledBy,
 * review-comments.mjs), and only a reply opens one. @param {any} existing  the review as it was @param {any} sent  the update
 * @param {any} kept  the review it makes
 */
function ownSettled(existing, sent, kept) {
  const resolved = (/** @type {any} */ block) =>
    new Set(
      (block.threads ?? []).filter((/** @type {any} */ t) => t.status === 'resolved' && startedBy(t, existing.handle)).map((/** @type {any} */ t) => t.id),
    );
  const [was, stays] = [resolved(existing.block), resolved(kept)];
  const ids = (sent.threads ?? [])
    .filter((/** @type {any} */ t) => t.status === 'open' && was.has(t.id) && stays.has(t.id))
    .map((/** @type {any} */ t) => t.id);
  if (!ids.length) return '';
  return ids.length === 1
    ? ` ${ids[0]} stays resolved: only a reply in it opens it again.`
    : ` ${ids.join(', ')} stay resolved: only a reply in one opens it again.`;
}

/**
 * A review update’s threads (#133, #1143): an answer from before #1143 becomes threads first, the update’s comments
 * in any name but its agent’s are left out, and the threads it leaves out that others started stay. existing is the
 * item as the update reads it, reviews what to write beside it when that changed, and note what the agent is told
 * of comments left out. Not a review: the block as it is.
 * @param {any} found  the block item as it was @param {any} block  the update, validated
 * @param {Map<string, string | null>} [unread]  the statuses the person set that the agent hasn’t read (#2215)
 * @param {Map<string, string>} [reopens]  the threads a reviewer opened again that it hasn’t read of, and who
 */
export function revisedReview(found, block, unread = new Map(), reopens = new Map()) {
  if (block.type !== 'review') return { existing: found, block, reviews: {}, note: '' };
  // A review stored before the author rule reads as its agent’s, as review_block and the person’s answer read it (#1208).
  const existing = answerThreads(ownedAuthors(found));
  const own = ownComments(existing, block);
  const theirs = keptReopens(keepReviewThreads(existing, readBack(existing, own.block), unread.keys()), reopens);
  const kept = keptStatuses(own.block, theirs.block, unread, standing(existing, unread));
  return {
    existing,
    block: kept.block,
    reviews: existing === found ? {} : { reviews: existing.reviews },
    note: droppedText(own.dropped, existing.handle) + goneText(block, kept.block) + ownSettled(existing, block, kept.block) + theirs.note + kept.note,
  };
}

/**
 * The unread statuses that still stand: a reply since, the person’s or a reviewer’s, or the thread’s starter, may have
 * changed one, and then that is the thread’s, not the notice’s.
 * @param {any} existing  the block item @param {Map<string, string | null>} unread  threadId → the person’s status
 */
function standing(existing, unread) {
  const now = new Map((existing.block.threads ?? []).map((/** @type {any} */ t) => [t.id, t.status]));
  return new Map([...unread].filter(([id, status]) => now.get(id) === status));
}

/**
 * The update’s threads with the status the person set on any whose notice the agent hasn’t read (unreadStatuses,
 * review-status.mjs), so its update can’t undo it, or drop the thread, unseen (#2215); and what the agent is told.
 * @param {any} sent  the update as sent @param {any} block  the update, its threads kept
 * @param {Map<string, string | null>} unread  what they set, by thread @param {Map<string, string | null>} stands  those that still do
 */
function keptStatuses(sent, block, unread, stands) {
  const ids = new Set((sent.threads ?? []).map((/** @type {any} */ t) => t.id));
  const said = ([id, status]) => `${id} (${status === 'resolved' ? 'resolved' : 'reopened'})`;
  const here = new Map((block.threads ?? []).map((/** @type {any} */ t) => [t.id, t.status]));
  const kept = [...unread].filter(([id]) => here.has(id) && !ids.has(id)).map(([id, status]) => said([id, status ?? here.get(id)]));
  const threads = (block.threads ?? []).map((t) => {
    const status = stands.get(t.id);
    if (!status || t.status === status || hasLeft(t)) return t;
    kept.push(said([t.id, status]));
    return { ...t, status };
  });
  if (!kept.length) return { block, note: '' };
  return {
    block: { ...block, threads },
    note: ` The person set ${kept.join(', ')}, which you haven’t read yet, so those stay, with the person’s status; you’ll hear of it in your next turn.`,
  };
}
