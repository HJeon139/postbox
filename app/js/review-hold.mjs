// Putting a place in a review back once it’s drawn anew, and the geometry it’s found by (review-place.mjs notes it).

import { holdView } from './view-jump.mjs';

/** The nearest box around el that scrolls, or the page’s. @param {Element} el */
function scrollerOf(el) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** The box a review’s block scrolls in: full screen, its own, even with too little in it to scroll. @param {Element} block */
export const boxOf = (block) => block.querySelector('.rv-full') ?? scrollerOf(block);

/** The top of what a scroller shows, on the screen. @param {Element} s */
const viewTop = (s) => (s === document.scrollingElement || s === document.documentElement ? 0 : s.getBoundingClientRect().top);

/** A review’s parts that start on a source line: Preview’s runs of text, marked by the renderer, and Lines’ line marks. @param {Element} node */
const linesIn = (node) => /** @type {HTMLElement[]} */ ([...node.querySelectorAll('.rv-preview .md [data-sl], .rv-doc .g-mark[data-line]')]);
/** The source line a part starts. @param {HTMLElement} el */
export const lineOf = (el) => Number(el.dataset.sl ?? el.dataset.line);

/**
 * Where the person is in a review.
 * @typedef {object} Place
 * @property {number} at  the place’s top on the screen
 * @property {number} [line]  the source line it’s at
 * @property {string} [box]  or the mark of the comment box with focus
 */

/**
 * The part of node, a review’s block, whose top is nearest the top of the view in box: what the person reads, rather
 * than a part above it whose last line still shows, with threads that can grow between the two. It can be out of sight
 * while a thread fills the view, but none is nearest while the whole block is. Searched from the part at i, since the
 * view moves a little at a time.
 * @param {Element} node @param {Element} box @param {number} [i] @returns {{ part: HTMLElement, i: number } | null}
 */
export function nearest(node, box, i = 0) {
  const top = viewTop(box);
  const r = node.getBoundingClientRect();
  if (!node.contains(box) && (r.bottom <= top || r.top >= top + box.clientHeight)) return null;
  const els = linesIn(node);
  if (!els.length) return null;
  const reaches = (/** @type {number} */ k) => els[k].getBoundingClientRect().bottom > top;
  let k = Math.min(Math.max(i, 0), els.length - 1);
  if (reaches(k)) while (k > 0 && reaches(k - 1)) k--;
  else while (k < els.length - 1 && !reaches(k)) k++;
  const gap = (/** @type {number} */ j) => Math.abs(els[j].getBoundingClientRect().top - top);
  if (k + 1 < els.length && gap(k + 1) < gap(k)) k++;
  return { part: els[k], i: k };
}

/**
 * Where the place is among node’s parts on source lines: the element it’s at, and taking it again where the person
 * reads in box, the view, searched from where it was. The parts are found each time: some are replaced once the block
 * is on the page, as a diagram’s is by its frame.
 * @param {HTMLElement} node @param {Place} followed
 */
function lineCursor(node, followed) {
  /** The part the place is at, and its index. @type {HTMLElement | undefined} */
  let part;
  let i = 0;
  /** The element the place is at: the comment box with focus, or its line’s part. */
  const placed = () => {
    if (followed.box) return node.querySelector(`textarea[${followed.box}]`);
    if (followed.line === undefined) return null;
    if (part?.isConnected) return part;
    const lines = linesIn(node);
    const at = lines.findIndex((el) => lineOf(el) >= /** @type {number} */ (followed.line));
    // With the end of the draft gone, the last part there is.
    i = at < 0 ? lines.length - 1 : at;
    part = lines[i];
    return part ?? null;
  };
  /** Takes the place again where the person reads now, after a scroll: none while the block is out of view. */
  const renote = (/** @type {Element} */ box) => {
    if (followed.box) return;
    const near = nearest(node, box, i);
    part = near?.part;
    followed.line = part && lineOf(part);
    if (!near) return;
    i = near.i;
    followed.at = near.part.getBoundingClientRect().top;
  };
  return { placed, renote };
}

/**
 * What keeps followed, the place, in node, the new block: put back as the block sizes, with the person’s scroll
 * added to it, and taken again where they read as they scroll, so it’s always a line near the top of the view.
 * place() is called as the hold starts, as the block changes size, and on each scroll of the box that holds it.
 * @param {HTMLElement} node @param {Place} followed
 */
export function placer(node, followed) {
  const { placed, renote } = lineCursor(node, followed);
  const box = boxOf(node);
  const full = node.contains(box);
  const transcript = /** @type {HTMLElement | null} */ (full ? null : node.closest('.transcript'));
  /**
   * Where a scroll shows. In a transcript, the block’s top on the screen: scrolling by what joined the page above the
   * block, as the window and the transcript do, doesn’t move it. Full screen, the box’s scrollTop.
   */
  const shown = () => (full ? -box.scrollTop : node.getBoundingClientRect().top);
  /** That, as the hold last left it, and how far down the block the place was. */
  let left = shown();
  let down = Number.NaN;
  /**
   * How far down the person’s scroll has moved the place since: every scroll of the box that the page didn’t make. The
   * transcript makes one, of as much as the block grew above what it holds, to put that back before the hold does.
   */
  const scrolled = () => {
    const moved = shown() - left;
    const grown = (placed()?.getBoundingClientRect().top ?? Number.NaN) - shown() - down;
    return Math.abs(grown) >= 1 && Math.abs(moved + grown) < 1 ? 0 : moved;
  };
  // In a transcript the hold’s move is the page’s, not the person’s: the transcript takes its anchor and what it holds
  // where the view is now (holdView), or it puts the same growth back again. Not carryView, which keeps them where they
  // were: its anchor on the block’s top, whose place on the screen the move changed, pulled the view back. Following
  // the end, the transcript goes back there after it, in the same frame.
  const place = () => {
    if (!node.isConnected) return;
    const moved = scrolled();
    followed.at += moved;
    const el = placed();
    const by = el ? el.getBoundingClientRect().top - followed.at : 0;
    if (Math.abs(by) >= 1) {
      box.scrollTop += by;
      if (transcript) holdView(transcript);
    }
    left = shown();
    // Only once they’ve scrolled: the block drawn anew is still sizing, and the line they read before it stays the place.
    if (moved) renote(box);
    down = (placed()?.getBoundingClientRect().top ?? Number.NaN) - left;
  };
  /** The place as it is now, with the person’s scroll since; null while the block is out of view. */
  const now = () => {
    if (!followed.box && followed.line === undefined) return null;
    // Drawn again twice at once, the first is off the page already: the place is as it was last.
    return { ...followed, at: followed.at + (node.isConnected ? scrolled() : 0) };
  };
  return { place, now, box };
}
