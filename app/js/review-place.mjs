// Where the person is in a review, kept when it’s drawn again for something an agent did: a revision, or a reviewer’s
// comments (designs/review-experience.md, “Revisions don’t move the person”). The comment box the person is typing in
// stays where it was on the screen; without one, the part of the draft at the top of the view does, followed into the
// revised text by its line. A repaint the person made (a click, a view they chose) isn’t held: it’s drawn from the
// same block.

import { followLines } from '/shared/review-follow.mjs';

/**
 * The block each review on the page was drawn from, so a repaint for a new one is told from the person’s own: an update
 * patches the item in place, with a new block.
 */
const drawnFrom = new WeakMap();

/** The nearest box around el that scrolls, or the page’s. @param {Element} el */
function scrollerOf(el) {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === 'auto' || y === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** The top of what a scroller shows, on the screen. @param {Element} s */
const viewTop = (s) => (s === document.scrollingElement || s === document.documentElement ? 0 : s.getBoundingClientRect().top);

/** A review’s parts that start on a source line: Preview’s runs of text, marked by the renderer, and Lines’ line marks. @param {Element} node */
const linesIn = (node) => /** @type {HTMLElement[]} */ ([...node.querySelectorAll('.rv-preview .md [data-sl], .rv-doc .g-mark[data-line]')]);
/** The source line a part starts. @param {HTMLElement} el */
const lineOf = (el) => Number(el.dataset.sl ?? el.dataset.line);

/**
 * The part in view whose top is nearest the view’s: what the person reads, rather than a part above it whose last line
 * still shows, with threads that can grow between the two. @param {HTMLElement[]} els @param {number} top
 */
function nearest(els, top) {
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

/**
 * The place held on each review that a repaint put back, until the person moves the view: a repaint while it holds
 * keeps the same place, since the block may not have finished sizing since the last one.
 * @type {Map<string, Place & { stop: () => void }>}
 */
const holding = new Map();
/** What the person does to move the view: keys typed into a field don’t. */
const MOVES = ['wheel', 'keydown', 'pointerdown', 'touchstart'];
const typed = (/** @type {Event} */ e) => e.type === 'keydown' && e.target instanceof Element && !!e.target.closest('textarea, input');
/** The marks of a review’s comment boxes: a new comment’s, a draft’s open for editing, and a correction’s (#858). */
const BOXES = ['data-new-comment', 'data-edit-draft', 'data-correcting'];

/**
 * Where the person is in old, the review on the page: the comment box with focus, or the source line nearest the top
 * of the view. @param {Element} old @returns {Place | null}
 */
function placeIn(old) {
  const active = document.activeElement;
  const box = active instanceof HTMLTextAreaElement && old.contains(active) ? BOXES.find((m) => active.hasAttribute(m)) : undefined;
  if (active && box) return { box, at: active.getBoundingClientRect().top };
  const first = nearest(linesIn(old), viewTop(scrollerOf(old)));
  return first ? { line: lineOf(first), at: first.getBoundingClientRect().top } : null;
}

/**
 * Scrolls what holds el by px: found from the new block, since a review full screen is its own scroll box, drawn anew
 * with it. It sets scrollTop rather than going through carryView, which would keep the transcript’s anchor on the
 * block’s top and so pull the view back; the transcript takes the move as the person’s, and its anchor from there.
 * @param {Element} el @param {number} px
 */
function scrollBy(el, px) {
  scrollerOf(el).scrollTop += px;
}

/** Where a place is in node, the new block. @param {HTMLElement} node @param {Place} p @returns {Element | undefined} */
const findIn = (node, p) => (p.box ? (node.querySelector(`textarea[${p.box}]`) ?? undefined) : linesIn(node).find((el) => lineOf(el) >= (p.line ?? 0)));

/**
 * Notes where the person is in the review now on the page for item, before it’s drawn again for a new block, and
 * returns what puts it back once node, the new block, has taken its place. A diagram or an image in the new block
 * sizes itself after that, and the page doesn’t anchor its scrolling (workbench.css), so the place is put back on
 * each change of the block’s size until the person moves the view. A repaint of the same block holds nothing.
 * @param {any} item @param {HTMLElement} node @param {string} from  the text on the page @param {string} to  the text
 * now @returns {() => void}
 */
export function holdPlace(item, node, from, to) {
  const old = document.querySelector(`[data-block-item="${CSS.escape(item.id)}"]`);
  drawnFrom.set(node, item.block);
  if (!old || !drawnFrom.has(old) || drawnFrom.get(old) === item.block) return () => {};
  const held = holding.get(item.id) ?? placeIn(old);
  if (!held) return () => {};
  const followed = held.box || from === to ? held : { ...held, line: followLines([{ line: held.line }], from, to)[0].line };
  const place = () => {
    const now = findIn(node, followed);
    const by = now ? now.getBoundingClientRect().top - followed.at : 0;
    if (now && Math.abs(by) >= 1) scrollBy(now, by);
  };
  return () => {
    holding.get(item.id)?.stop();
    if (!node.isConnected) return;
    // Its first call comes once the new block is laid out, before it’s painted, so placing it there forces no layout.
    const sizes = new ResizeObserver(() => (node.isConnected ? place() : stop()));
    const stop = () => {
      sizes.disconnect();
      for (const m of MOVES) removeEventListener(m, moved, true);
      if (holding.get(item.id)?.stop === stop) holding.delete(item.id);
    };
    const moved = (/** @type {Event} */ e) => typed(e) || stop();
    sizes.observe(node);
    for (const m of MOVES) addEventListener(m, moved, true);
    holding.set(item.id, { ...followed, stop });
  };
}
