// Putting a place in a review back once it’s drawn anew, and the geometry it’s found by (review-place.mjs notes it).

import { holdView } from './view-jump.mjs';

/** The nearest box around el that scrolls, or the page’s. @param {Element} el */
export function scrollerOf(el) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** The top of what a scroller shows, on the screen. @param {Element} s */
export const viewTop = (s) => (s === document.scrollingElement || s === document.documentElement ? 0 : s.getBoundingClientRect().top);

/** A review’s parts that start on a source line: Preview’s runs of text, marked by the renderer, and Lines’ line marks. @param {Element} node */
export const linesIn = (node) => /** @type {HTMLElement[]} */ ([...node.querySelectorAll('.rv-preview .md [data-sl], .rv-doc .g-mark[data-line]')]);
/** The source line a part starts. @param {HTMLElement} el */
export const lineOf = (el) => Number(el.dataset.sl ?? el.dataset.line);

/**
 * The part in view whose top is nearest the view’s: what the person reads, rather than a part above it whose last line
 * still shows, with threads that can grow between the two. @param {HTMLElement[]} els @param {number} top
 */
export function nearest(els, top) {
  let best = null;
  let gap = Infinity;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.bottom <= top) continue;
    if (Math.abs(r.top - top) >= gap) break;
    best = el;
    gap = Math.abs(r.top - top);
  }
  return best;
}

/**
 * Where the person is in a review.
 * @typedef {object} Place
 * @property {number} at  the place’s top on the screen
 * @property {number} [line]  the source line it’s at
 * @property {string} [box]  or the mark of the comment box with focus
 */

/** Where a place is in node, the new block. @param {HTMLElement} node @param {Place} p @returns {Element | undefined} */
const findIn = (node, p) => (p.box ? (node.querySelector(`textarea[${p.box}]`) ?? undefined) : linesIn(node).find((el) => lineOf(el) >= (p.line ?? 0)));

/**
 * What puts followed, the place, back in node, the new block, with the person’s scroll since added to it.
 * @param {HTMLElement} node @param {Place} followed
 */
export function placer(node, followed) {
  // What holds the new block, found from it, since a review full screen is its own scroll box, drawn anew with it.
  /** @type {Element | null} */
  let box = null;
  /**
   * Where the person’s scroll shows. In a transcript, the block’s top on the screen: a window carry, or the
   * transcript holding its place through growth above the block, scrolls without moving it, and growth inside the
   * block doesn’t move it either. Full screen, the box’s scrollTop: nothing else scrolls it.
   */
  const shown = () => {
    if (!box) return 0;
    if (node.contains(box)) return -box.scrollTop;
    return node.getBoundingClientRect().top;
  };
  /** That, as the hold last left it. */
  let left = 0;
  /** How far down the person’s scroll has moved the place since the hold last put it back. */
  const scrolled = () => (box ? shown() - left : 0);
  // In a transcript the hold’s move is the page’s, not the person’s: reading, the transcript takes its anchor and what
  // it holds where the view is now (holdView), or it puts the same growth back again. Not carryView, which keeps them
  // where they were: its anchor on the block’s top, whose place on the screen the move changed, pulled the view back.
  // Following the end, it holds nothing to put back, and holdView there would take a turn up for its own move.
  /** Puts the place back, and says whether it’s still in view: once the person has scrolled it out, there’s none. */
  const place = () => {
    const el = findIn(node, followed);
    if (!el) return true;
    const moved = scrolled();
    followed.at += moved;
    box ??= scrollerOf(el);
    const r = el.getBoundingClientRect();
    const top = viewTop(box);
    if (moved && (followed.at + r.height <= top || followed.at >= top + box.clientHeight)) return false;
    const by = r.top - followed.at;
    if (Math.abs(by) >= 1) {
      box.scrollTop += by;
      const transcript = node.contains(box) ? null : node.closest('.transcript');
      if (transcript instanceof HTMLElement && transcript.dataset.viewMode === 'reading') holdView(transcript);
    }
    left = shown();
    return true;
  };
  /** The box that holds the block, once found. */
  const holder = () => box;
  return { place, scrolled, holder };
}
