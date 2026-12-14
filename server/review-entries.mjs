// What one entry of an author’s update does to one thread of its review (#2217, designs/architecture/review-updates.md,
// “An entry”): the words in it that are new, the status it leaves, or why it’s left out. These only decide: they read the
// thread as it is by now, and server/review-update.mjs writes what they say.

import { ADDRESSED, OUTDATED, PERSON } from '../shared/review-comments.mjs';

/** What marks a comment handled. Which of them it becomes is its starter’s to settle, so an entry may say either. */
const HANDLED = new Set(['resolved', ADDRESSED]);

/**
 * @typedef {{ author: string, text: string }} Said
 * @typedef {{ author?: string, text: string }} Sent
 * @typedef {import('../shared/review-entries.mjs').Entry} Entry
 * @typedef {{ id: string, why: string, [k: string]: any }} Told  one thing the author is told (review-told.mjs)
 */

/** A name as an agent may write it: without its @, or in another case. @param {string} name */
const plain = (name) => name.trim().replace(/^@/, '').toLowerCase();

/**
 * The comments sent, each by its author in the thread. A name nobody there has is the person’s, since agents write them
 * as “The person” or “You” (#1208). One with no name is the author’s own; but in a copy that names nobody else, it’s
 * whoever said it, and has none. Nor is it the author’s where it has another’s exact words and more follows
 * it, or other comments do with no names either: that’s what the author answers, as events give a comment’s words with no
 * name, or the thread sent back.
 * @param {Sent[]} comments @param {Said[]} said @param {{ own: string, same: (c: Sent, s: Said) => boolean }} by
 * @returns {Sent[]}
 */
function named(comments, said, { own, same }) {
  const names = new Map([...said.map((s) => s.author), own].map((a) => [plain(a), a]));
  const read = comments.map(({ author, text }) => (author === undefined ? { text } : { author: names.get(plain(author)) ?? PERSON, text }));
  const [first] = read;
  const copies = first && said.length > 0 && same(first, said[0]) && (first.author === undefined || first.author === said[0].author);
  const namesNobody = read.every((c) => c.author === undefined || c.author === own);
  if (copies && namesNobody) return read;
  return read.map((c, i) => {
    if (c.author !== undefined) return c;
    const quotes = i < read.length - 1 || (namesNobody && read.length > 1);
    const theirs = quotes ? said.findLast((s) => s.author !== own && same(c, s)) : undefined;
    return { ...c, author: theirs?.author ?? own };
  });
}

/**
 * The words of an entry that its thread doesn’t have. Each comment is matched in order, to the next one after the last
 * match: from the start for a copy of the thread, and for a reply from after the last comment by someone else, so a
 * second “Done.” is new once someone has spoken since the first.
 * @param {Sent[]} comments @param {Said[]} said  the thread’s @param {{ own: string, same: (c: Sent, s: Said) => boolean }} by
 *   own: the author’s @handle; same: whether two have the same words
 * @returns {{ words: string[], others: number, unsure: number, copy: boolean }}  words: the author’s new ones; others: how
 *   many in another name the thread never had; unsure: how many with no name that nothing there matches, before one that
 *   does: an old or rephrased reading of someone’s comment, as likely as the author’s own; copy: whether it’s the thread sent back
 */
export function newWords(comments, said, { own, same }) {
  const sent = named(comments, said, { own, same });
  const matches = (/** @type {Sent} */ c, /** @type {Said} */ s) => same(c, s) && (c.author === undefined || c.author === s.author);
  const copy = sent.some((c) => c.author !== undefined && c.author !== own) || (sent.length > 0 && said.length > 0 && matches(sent[0], said[0]));
  let from = copy ? 0 : said.findLastIndex((s) => s.author !== own) + 1;
  const there = (/** @type {Sent} */ c) => said.some((s) => same(c, s));
  const lastThere = comments.findLastIndex(there);
  let others = 0;
  let unsure = 0;
  const words = [];
  for (const [i, c] of sent.entries()) {
    const at = said.findIndex((s, k) => k >= from && matches(c, s));
    if (at >= 0) from = at + 1;
    else if (comments[i].author === undefined && i < lastThere && !there(c)) unsure++;
    else if (c.author === own || c.author === undefined) words.push(c.text);
    else if (!there(c)) others++;
  }
  return { words, others, unsure, copy };
}

/**
 * A thread as decide reads it: its starter, its status, whether its text is gone from the draft (hasLeft), whether the
 * entry names another place than the thread’s, and what was said in it.
 * @typedef {{ starter: string, status: string, gone: boolean, elsewhere: boolean, said: Said[] }} View
 */

/**
 * What an entry does to a thread there is.
 * @param {Entry} entry @param {View} thread
 * @param {{ own: string, same: (c: Sent, s: Said) => boolean, unread?: { status: string, by: string }, fits: (words: string[], next: string) => string | null }} by
 *   unread: a change of status the author hasn’t read; fits: why the review can’t hold it, or null
 * @returns {{ left: string | Record<string, any> } | { words: string[], status: string, opens: boolean, told: Record<string, any>[] }}
 *   opens: whether it opens a finished thread again
 */
export function decide(entry, thread, { own, same, unread, fits }) {
  const { status: asks, comments, blank } = entry;
  if (blank) return { left: 'it has neither a status nor a comment.' };
  const { status: was, said, gone } = thread;
  const finished = was === 'resolved' || gone;
  const { words: made, others, unsure, copy } = newWords(comments, said, { own, same });
  // A new comment under a taken id: nobody starts one already resolved, so one sent so is about the thread there is.
  if (thread.elsewhere && made.length > 0 && made.length === comments.length && !copy && !HANDLED.has(asks ?? '')) return { left: { taken: true } };
  // Last round’s reply, sent along with the next: its author’s own old words don’t open a finished thread.
  const old = finished && !copy && comments.every((c) => said.some((s) => s.author === own && same(c, s)));
  const words = old ? [] : made;
  const replied = words.length > 0;
  const next = nextStatus(thread, { asks, replied, own });
  // Someone set this status since the author last read the thread, so it stands, with the author’s words added.
  const stands = unread?.status === was;
  const status = stands ? was : next;
  const full = fits(words, status);
  if (full) return { left: full };
  const why =
    stands && (next !== was || (asks === 'open' && was === 'resolved')) ? 'unread' : whyAsIs(entry, thread, { replied, next, copy, unsure: unsure > 0 });
  const told = [
    ...(why ? [{ why, status, ...(why === 'unread' ? { by: unread?.by } : {}) }] : []),
    ...(others ? [{ why: 'others', n: others }] : []),
    ...(unsure ? [{ why: 'unsure', n: unsure }] : []),
  ];
  return { words, status, opens: finished && status === 'open' && was !== 'open', told };
}

/**
 * The status an entry leaves (designs/architecture/review-updates.md, “What an entry does”). One whose text is gone,
 * sent as handled, is done already: it stays as it was, with any words in it (the owner, 13 December 2026).
 * @param {View} thread @param {{ asks?: string, replied: boolean, own: string }} entry
 */
function nextStatus({ status: was, gone, starter }, { asks, replied, own }) {
  if (HANDLED.has(asks ?? '')) {
    const moves = was === 'open' || (was === 'resolved' && replied && !gone);
    if (!moves) return was;
    return starter === own ? 'resolved' : ADDRESSED;
  }
  return replied && (was !== ADDRESSED || asks === 'open') ? 'open' : was;
}

/**
 * What the author is told where an entry did less than it may have meant, or nothing.
 * @param {Entry} entry @param {View} thread @param {{ replied: boolean, next: string, copy: boolean, unsure: boolean }} did
 */
function whyAsIs({ status: asks, comments }, { status: was, gone }, { replied, next, copy, unsure }) {
  const handled = HANDLED.has(asks ?? '');
  if (replied) return handled && gone ? 'done' : null;
  // What was left out is said for itself.
  if (unsure) return null;
  if (comments.length && !copy) return next === was ? 'said' : 'moved';
  if (next !== was) return null;
  if (handled && was === OUTDATED) return 'gone';
  return asks === 'open' && was !== 'open' && !comments.length ? 'closed' : 'same';
}

/**
 * What an entry does whose id the review doesn’t have: it starts a comment, in the author’s words, where the draft has
 * its place. @param {Entry} entry
 * @param {{ own: string, fits: (words: string[], next: string) => string | null, placeError: (place: Record<string, any>) => string | null }} by
 * @returns {{ left: string } | { words: string[], place: Record<string, any>, told: Record<string, any>[] }}
 */
export function started({ status, comments, place }, { own, fits, placeError }) {
  const words = comments.filter((c) => c.author === undefined || plain(c.author) === plain(own)).map((c) => c.text);
  const others = comments.length - words.length;
  if (HANDLED.has(status ?? '') || !comments.length || !Object.keys(place).length)
    return { left: 'the review has no thread with that id. A new comment needs a place, such as line, and isn’t sent resolved.' };
  if (!words.length) return { left: 'its words are in another name, and update_block adds only yours.' };
  const why = placeError(place) ?? fits(words, 'open');
  return why ? { left: why } : { words, place, told: others ? [{ why: 'others', n: others }] : [] };
}
