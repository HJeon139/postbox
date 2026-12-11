// Where the person is in a review, kept when it’s drawn again for something an agent did: a revision, or a reviewer’s
// comments (designs/review-experience.md, “Revisions don’t move the person”). The comment box the person is typing in
// stays where it was on the screen; without one, the part of the draft at the top of the view does, followed into the
// revised text by its line. A repaint the person made (a click, a view they chose) isn’t held: it’s drawn from the
// same block.

import { followLines } from '/shared/review-diff.mjs';
import { holdView } from './view-jump.mjs';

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
 * The place held on each review that a repaint put back, until the person acts on the page: a repaint while it holds
 * keeps the same place, since the block may not have finished sizing since the last one. Once the person has scrolled
 * since, it’s null: the place is where they scrolled to, noted afresh.
 * @type {Map<string, { kept: () => Place | null, stop: () => void }>}
 */
const holding = new Map();
/**
 * What the person does that can change the page under the view, a click or a key, ends the hold: keys typed into a
 * field don’t. Their scroll, a wheel turn, doesn’t: the hold goes on, the turn added to the place, so the block’s own
 * sizing after a repaint still doesn’t move them, and their turn is neither held back nor undone (#2243).
 */
const MOVES = ['keydown', 'pointerdown', 'touchstart'];
const typed = (/** @type {Event} */ e) => e.type === 'keydown' && e.target instanceof Element && !!e.target.closest('textarea, input');
/** What puts each held review’s place back, by its block. */
const placing = /** @type {WeakMap<Element, () => void>} */ (new WeakMap());
/**
 * Puts the places back as their blocks change size. One observer for every review, made as the page loads, so its
 * call in a frame comes before a transcript’s (view-state.mjs), whose observers come later: told the review moved the
 * view (holdView), the transcript doesn’t put back the same growth again, which the review would then take for the
 * person’s scroll.
 */
const sizes = new ResizeObserver((entries) => {
  for (const e of entries) placing.get(e.target)?.();
});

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

/** Where a place is in node, the new block. @param {HTMLElement} node @param {Place} p @returns {Element | undefined} */
const findIn = (node, p) => (p.box ? (node.querySelector(`textarea[${p.box}]`) ?? undefined) : linesIn(node).find((el) => lineOf(el) >= (p.line ?? 0)));

/**
 * What puts followed, the place, back in node, the new block, with the person’s scroll since added to it.
 * @param {HTMLElement} node @param {Place} followed
 */
function placer(node, followed) {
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

/**
 * Notes where the person is in the review now on the page for item, before it’s drawn again for a new block, and
 * returns what puts it back once node, the new block, has taken its place. A diagram or an image in the new block
 * sizes itself after that, and the page doesn’t anchor its scrolling (workbench.css), so the place is put back on
 * each change of the block’s size, their scroll added to it, until they click or press a key (MOVES) or scroll the
 * place out of view. A repaint of the same block holds nothing.
 * @param {any} item @param {HTMLElement} node @param {string} from  the text on the page @param {string} to  the text
 * now @returns {() => void}
 */
export function holdPlace(item, node, from, to) {
  const old = document.querySelector(`[data-block-item="${CSS.escape(item.id)}"]`);
  drawnFrom.set(node, item.block);
  if (!old || !drawnFrom.has(old) || drawnFrom.get(old) === item.block) return () => {};
  const held = holding.get(item.id)?.kept() ?? placeIn(old);
  if (!held) return () => {};
  const followed = held.box || from === to ? { ...held } : { ...held, line: followLines([{ line: held.line }], from, to)[0].line };
  const { place, scrolled, holder } = placer(node, followed);
  return () => {
    holding.get(item.id)?.stop();
    if (!node.isConnected) return;
    const stop = () => {
      for (const el of sized) {
        sizes.unobserve(el);
        placing.delete(el);
      }
      for (const m of MOVES) removeEventListener(m, moved, true);
      if (holding.get(item.id)?.stop === stop) holding.delete(item.id);
    };
    const moved = (/** @type {Event} */ e) => typed(e) || stop();
    // Put back now, before the person’s next wheel turn can land: full screen, the new box is at its top until then.
    // It lays the new block out, once; the observer’s first call comes before it’s painted, and puts back what sized.
    place();
    // What changes size as the draft sizes: the block, and full screen, what’s in its own box, fixed over the window,
    // while the block keeps its height in the conversation.
    const box = holder();
    const sized = [node, ...(box && node.contains(box) ? box.children : [])];
    for (const el of sized) {
      placing.set(el, () => (node.isConnected && place() ? undefined : stop()));
      sizes.observe(el);
    }
    for (const m of MOVES) addEventListener(m, moved, true);
    holding.set(item.id, { kept: () => (Math.abs(scrolled()) < 1 ? followed : null), stop });
  };
}
