// Where the person is in a review, kept when it’s drawn again for something an agent did: a revision, or a reviewer’s
// comments (designs/review-experience.md, “Revisions don’t move the person”). The part of the draft at the top of the
// view stays where it was on the screen, followed into the revised text by its line. A repaint the person made (a
// click, a view they chose) isn’t held: it’s drawn from the same item.

import { followLines } from '/shared/review-diff.mjs';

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
 * The place held on each review that a repaint put back, until the person moves the view: a repaint while it holds
 * keeps the same place, since the block may not have finished sizing since the last one.
 * @type {Map<string, { scroller: Element, line: number, at: number, stop: () => void }>}
 */
const holding = new Map();
/** What the person does to move the view. */
const MOVES = ['wheel', 'keydown', 'pointerdown', 'touchstart'];

/**
 * Where the person is in old, the review on the page: the source line nearest the top of the view, and its place on
 * the screen. @param {Element} old @returns {{ scroller: Element, line: number, at: number } | null}
 */
function placeIn(old) {
  const scroller = scrollerOf(old);
  const first = nearest(linesIn(old), viewTop(scroller));
  return first ? { scroller, line: lineOf(first), at: first.getBoundingClientRect().top } : null;
}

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
  const { scroller, at } = held;
  const [{ line }] = from === to ? [held] : followLines([{ line: held.line }], from, to);
  const place = () => {
    const now = linesIn(node).find((el) => lineOf(el) >= /** @type {number} */ (line));
    const by = now ? now.getBoundingClientRect().top - at : 0;
    if (Math.abs(by) >= 1) scroller.scrollTop += by;
  };
  return () => {
    holding.get(item.id)?.stop();
    if (!node.isConnected) return;
    place();
    const sizes = new ResizeObserver(() => (node.isConnected ? place() : stop()));
    const stop = () => {
      sizes.disconnect();
      for (const m of MOVES) removeEventListener(m, stop, true);
      if (holding.get(item.id)?.stop === stop) holding.delete(item.id);
    };
    sizes.observe(node);
    for (const m of MOVES) addEventListener(m, stop, true);
    holding.set(item.id, { scroller, line: /** @type {number} */ (line), at, stop });
  };
}
