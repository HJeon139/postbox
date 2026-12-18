// A comment thread on a review as one line until it’s opened (#2217, designs/review-experience.md, “Threads: states,
// collapse and older revisions”): who started it, its status, its quote, its first words and how many replies, as a row
// of Work’s list is. What the person opens stays open, and no comment they can see folds away, whatever agents do, until
// a reload.

import { authorName, PERSON } from '/shared/review-comments.mjs';
import { plainText } from '/shared/text.mjs';
import { h, icon, plural } from './dom.mjs';

/** How many of a long thread’s newest comments show under its first. */
const NEWEST = 2;

/**
 * What the person has done with each thread on this page, by the review’s item and the thread: whether it’s open, and
 * how many of its comments are folded after the first, fixed as it was opened.
 * @type {Map<string, Map<string, { open: boolean, folded?: number }>>}
 */
const threads = new Map();
/** @param {string} itemId @param {string} id */
function stateOf(itemId, id) {
  const of = threads.get(itemId) ?? new Map();
  threads.set(itemId, of);
  const state = of.get(id) ?? { open: false };
  of.set(id, state);
  return state;
}
/** Whether the person opened a thread. @param {string} itemId @param {string} id */
export const isOpen = (itemId, id) => Boolean(threads.get(itemId)?.get(id)?.open);
/** Opens a thread, or closes it. @param {string} itemId @param {string} id @param {boolean} [open] */
export function setOpen(itemId, id, open = true) {
  const state = stateOf(itemId, id);
  // Opened again, it’s folded as it is now: it may have grown while it was closed.
  if (open && !state.open) delete state.folded;
  state.open = open;
}

/** How many of its comments each of a review’s threads had from the person, as last drawn. @type {Map<string, Map<string, number>>} */
const mine = new Map();
/**
 * Opens the threads the person has said something in since the review was last drawn: what they just sent is in sight.
 * As the page first draws a review, none has. @param {string} itemId @param {any[]} list  its threads
 * @param {string[] | null} [said]  those its events named, where its comments come apart from it (review-whole.mjs): a load
 *   brings the person’s words in too
 */
export function openSaid(itemId, list, said = null) {
  if (said) {
    for (const id of said) setOpen(itemId, id);
    return;
  }
  const was = mine.get(itemId);
  const now = new Map(list.map((t) => [t.id, t.comments.filter((/** @type {any} */ c) => c.author === PERSON).length]));
  mine.set(itemId, now);
  if (was) for (const [id, n] of now) if (n > (was.get(id) ?? 0)) setOpen(itemId, id);
}

/** The comments folded between a thread’s first and its newest: how many, from its second on. @param {string} itemId @param {any} t */
export function foldedIn(itemId, t) {
  const state = stateOf(itemId, t.id);
  state.folded ??= Math.max(0, t.comments.length - 1 - NEWEST);
  return state.folded;
}
/** How many folded comments one press shows (#2217): the next 50 below those shown, as a page of them is. */
export const UNFOLD = 50;
/** Shows the next of them, those nearest the ones shown. @param {string} itemId @param {string} id */
export function unfold(itemId, id) {
  const state = stateOf(itemId, id);
  state.folded = Math.max(0, (state.folded ?? 0) - UNFOLD);
}

/** A thread’s first words, on one line: of one that’s only code, the code’s first line. @param {any} t */
export function firstWords(t) {
  const text = t.comments[0].text.slice(0, 600);
  const code = () => text.split('\n').find((/** @type {string} */ line) => line.trim() && !/^\s*(`{3}|~{3})/.test(line));
  return (plainText(text) || code() || 'Code').replace(/\s+/g, ' ').trim();
}

/**
 * The line: a button that opens the thread under it, or closes it. Its name is what it shows, with where the thread is.
 * @param {any} t
 * @param {{ open: boolean, held: boolean, place: string, alone: boolean, status: any, unread: string | null, toggle: () => void }} at
 *   held: it has something of the person’s in it, so it stays open; place: where it is; alone: with no text to be under;
 *   unread: what stands for who started it and their words, while those aren’t here
 */
export function threadLine(t, { open, held, place, alone, status, unread, toggle }) {
  const replies = t.comments.length - 1;
  return h(
    'button.rv-one',
    {
      type: 'button',
      'aria-expanded': String(open),
      'aria-disabled': held ? 'true' : null,
      // Its words change with each reply: block-focus.mjs finds it by this.
      'data-part': `thread:${t.id}`,
      onclick: () => held || toggle(),
    },
    icon('right', 'i-sm'),
    h('b', unread ? '' : authorName(t.comments[0].author).replace(/^@/, ''), h('span.sr-only', alone ? ' ' : ` on ${place} `)),
    alone ? h('span', place) : null,
    status,
    // Opened, the whole of both is right under it.
    open || typeof t.quote !== 'string' ? null : h('q.rv-quote', t.quote),
    h('span.rv-words', unread ?? (open ? '' : firstWords(t))),
    replies ? h('span.dim.rv-count', plural(replies, 'reply', 'replies')) : null,
  );
}
