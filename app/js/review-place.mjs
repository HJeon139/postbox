// Where the person is in a review, kept when it’s drawn again for something an agent did: a revision, or a reviewer’s
// comments (designs/review-experience.md, “Revisions don’t move the person”). The comment box the person is typing in
// stays where it was on the screen; without one, the part of the draft at the top of the view does, followed into the
// revised text by its line. A repaint the person made (a click, a view they chose) isn’t held: it’s drawn from the
// same block.

import { followLines } from '/shared/review-diff.mjs';
import { lineOf, linesIn, nearest, placer, scrollerOf, viewTop } from './review-hold.mjs';

/** @typedef {import('./review-hold.mjs').Place} Place */

/**
 * The block each review on the page was drawn from, so a repaint for a new one is told from the person’s own: an update
 * patches the item in place, with a new block.
 */
const drawnFrom = new WeakMap();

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
