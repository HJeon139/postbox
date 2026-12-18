// A review’s draft comments, kept over a reload (#1144), as the composer keeps its text under pb-draft-<threadId> and
// its files under pb-draft-files-<threadId> (#849). Each review block’s comments and verdict are kept in localStorage
// with the revision and the text they were written on, under pb-review-draft-<itemId>. A submit forgets them. Only
// comments the review could send are kept, as many as there are (#2217), with that text up to LIMITS.longText, and at most
// KEPT_DRAFTS reviews, the oldest dropped first; one answered since loses what that answer sent (#2215), and a
// closed one keeps its entry, since its agent can open it again (#2217). A full storage fails quietly.

import { LIMITS } from '/shared/limits.mjs';
import { commentErrors, VERDICTS } from '/shared/review-comments.mjs';

const storageKey = (itemId) => `pb-review-draft-${itemId}`;
/** The most review drafts kept: each can hold a review’s whole text, so a cap keeps them from filling the storage. */
export const KEPT_DRAFTS = 20;
/** The kept drafts’ item ids, oldest first, so the oldest goes when there are too many. */
const INDEX_KEY = 'pb-review-drafts';
/** @type {Map<string, string>} each item’s last kept value, so a repaint that changes nothing writes nothing */
const last = new Map();

/** A comment as it’s sent, without the page’s own marks. @param {any} c */
const sendable = ({ moved: _m, gone: _g, inSend: _s, ...c }) => c;
/** Whether a kept comment is one the review could send. @param {any} c */
const usable = (c) => !!c && typeof c === 'object' && commentErrors(sendable(c), 'c').length === 0;

/** On a draft comment, the answers that took it and haven’t come back (markSent, review-draft.mjs). */
export const SENT = Symbol('sent');

/**
 * A review draft as it’s kept, '' with no comments, and whether that’s all of it: not a comment the review couldn’t send,
 * nor a text past LIMITS.longText. @param {number} revision @param {any} d  the draft
 */
function entryOf(revision, d) {
  const comments = d.comments.filter(usable);
  // The text they were written on goes with them, so a reload follows them into a revision as an open page does.
  const on = typeof d.on === 'string' && d.on.length <= LIMITS.longText ? d.on : null;
  const sent = comments.map((/** @type {any} */ c) => Object.values(c[SENT] ?? {}));
  // A send that stopped partway, which goes on as the review is opened again (review-parts.mjs).
  const unfinished = d.unfinished ?? undefined;
  const value = comments.length ? JSON.stringify({ revision, verdict: d.verdict, comments, sent, on, unfinished }) : '';
  return { value, whole: comments.length === d.comments.length && (on !== null || typeof d.on !== 'string') };
}

/**
 * Keeps a review draft’s comments, with the answers that took each, and its verdict, or forgets the entry once it has no comments. O(its comments), and
 * nothing is written when the value is the one kept last.
 * @param {string} itemId @param {number} revision  the revision the comments are on @param {any} d  the draft
 */
export function keepReviewDraft(itemId, revision, d) {
  const { value } = entryOf(revision, d);
  if (last.get(itemId) === value) return;
  last.set(itemId, value);
  try {
    // The oldest goes first, so a storage full at KEPT_DRAFTS has room for this one.
    reindex(itemId, !!value);
    if (value) localStorage.setItem(storageKey(itemId), value);
    else localStorage.removeItem(storageKey(itemId));
  } catch {}
}

/**
 * The index with itemId last, if it’s kept, or left out; past KEPT_DRAFTS, the oldest entries are removed, never
 * itemId’s. O(KEPT_DRAFTS). @param {string} itemId @param {boolean} keeps
 */
function reindex(itemId, keeps) {
  let ids = [];
  try {
    const read = JSON.parse(localStorage.getItem(INDEX_KEY) ?? '[]');
    if (Array.isArray(read)) ids = read.filter((x) => typeof x === 'string' && x !== itemId);
  } catch {}
  if (keeps) ids.push(itemId);
  while (ids.length > KEPT_DRAFTS) {
    const oldest = /** @type {string} */ (ids.shift());
    localStorage.removeItem(storageKey(oldest));
    last.delete(oldest);
  }
  localStorage.setItem(INDEX_KEY, JSON.stringify(ids));
}

/** Whether the browser has all of a review’s draft as it is now: it refuses when it’s full, and keeps KEPT_DRAFTS. @param {string} itemId @param {any} d  the draft */
export function keptReview(itemId, d) {
  const stored = localStorage.getItem(storageKey(itemId));
  if (!stored) return false;
  const { value, whole } = entryOf(JSON.parse(stored).revision, d);
  return whole && value === stored;
}

/** Forgets a review’s kept draft, as a submit does. @param {string} itemId */
export function forgetReviewDraft(itemId) {
  last.set(itemId, '');
  try {
    localStorage.removeItem(storageKey(itemId));
    reindex(itemId, false);
  } catch {}
}

/** A kept comment with the marks it had. @param {any} c @param {any} marks  as kept */
function marked(c, marks) {
  const good = Array.isArray(marks) ? marks.filter((m) => Number.isFinite(m?.at) && Number.isFinite(m?.revision)) : [];
  return good.length && c && typeof c === 'object' ? { ...c, [SENT]: Object.fromEntries(good.map((m, i) => [`kept-${i}`, m])) } : c;
}

/**
 * A new draft with what was kept for the review put back, on the text they were written on: renderReview then
 * follows them from it into the text now, as it does a draft open during a revision (#123), so a reload reads the same
 * as a page left open. An entry without that text (an app review’s, or a malformed one) keeps its comments as they were.
 * @param {string} itemId @param {any} d  a new draft for its text
 */
export function restoreReviewDraft(itemId, d) {
  let kept;
  try {
    kept = JSON.parse(localStorage.getItem(storageKey(itemId)) ?? 'null');
  } catch {
    kept = null;
  }
  if (!kept || !Array.isArray(kept.comments)) return d;
  // A send that landed after this page was left took its comments (#2215): each keeps its marks, so it leaves the draft as
  // on a page left open (dropSent, review-draft.mjs), and one written since, in the same words or not, stays.
  const comments = kept.comments.map((/** @type {any} */ c, /** @type {number} */ i) => marked(c, kept.sent?.[i])).filter(usable);
  const verdict = VERDICTS.includes(kept.verdict) ? kept.verdict : d.verdict;
  const on = typeof kept.on === 'string' && kept.on.length <= LIMITS.longText ? kept.on : d.on;
  const unfinished = sendOf(kept.unfinished);
  return { ...d, verdict, comments, on, ...(unfinished ? { unfinished, resume: true } : {}) };
}

/** A kept send that stopped partway, checked, or null. @param {any} u */
function sendOf(u) {
  if (!u || typeof u !== 'object' || typeof u.send !== 'string' || u.send.length > 64) return null;
  if (![u.of, u.revision, u.next].every(Number.isSafeInteger) || !VERDICTS.includes(u.verdict)) return null;
  return { send: u.send, of: u.of, next: u.next, verdict: u.verdict, revision: u.revision };
}
