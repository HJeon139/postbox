// Where the person is in a review, kept when it’s drawn again for something an agent did: a revision, or a reviewer’s
// comments (designs/review-experience.md, “Revisions don’t move the person”). The comment box the person is typing in
// stays where it was on the screen; without one, the part of the draft at the top of the view does, followed into the
// revised text by its line. A repaint the person made (a click, a view they chose) isn’t held: it’s drawn from the
// same block.

import { followLines } from '/shared/review-diff.mjs';
import { boxOf, lineOf, nearest, placer } from './review-hold.mjs';
import { canScroll } from './scroll-input.mjs';

/** @typedef {import('./review-hold.mjs').Place} Place */

/**
 * The block each review on the page was drawn from, so a repaint for a new one is told from the person’s own: an update
 * patches the item in place, with a new block.
 */
const drawnFrom = new WeakMap();

/**
 * The place held on each review that a repaint put back, until the person acts on the page: a repaint while it holds
 * keeps the same place, as it is now (placer), since the block may not have finished sizing since the last one.
 * @type {Map<string, { now: () => Place | null, stop: () => void }>}
 */
const holding = new Map();
/**
 * What the person does that can change the page under the view ends the hold: a click, or a key that isn’t typed into a
 * field or a scroll’s. Their scroll, by wheel, touch or keys, doesn’t: the hold goes on, the scroll added to the place,
 * so the block’s own sizing after a repaint still doesn’t move them, and their scroll is neither held back nor undone
 * (#2243).
 */
const MOVES = ['keydown', 'click'];
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta']);
/** A key that changes nothing on the page: one that scrolls, one typed into a field, or a modifier. @param {Event} e */
const harmless = (e) =>
  e instanceof KeyboardEvent && (canScroll(e) || MODIFIERS.has(e.key) || (e.target instanceof Element && !!e.target.closest('textarea, input')));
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
 * of the view; null with none of it in view. @param {Element} old @returns {Place | null}
 */
function placeIn(old) {
  const active = document.activeElement;
  const box = active instanceof HTMLTextAreaElement && old.contains(active) ? BOXES.find((m) => active.hasAttribute(m)) : undefined;
  if (active && box) return { box, at: active.getBoundingClientRect().top };
  const near = nearest(old, boxOf(old));
  return near && { line: lineOf(near.part), at: near.part.getBoundingClientRect().top };
}

/** The key of the item before the one a block is in. @param {Element} block */
const itemBefore = (block) => /** @type {HTMLElement | null | undefined} */ (block.closest('.transcript > [data-key]')?.previousElementSibling)?.dataset.key;
/** Whether the person reads block: it’s full screen, has their focus, or is across the middle of the window, as the transcript has it. @param {Element} block */
function isRead(block) {
  if (block.querySelector('.rv-full')) return true;
  const r = block.getBoundingClientRect();
  const middle = innerHeight / 2;
  return (r.top <= middle && r.bottom >= middle) || block.contains(document.activeElement);
}

/**
 * Where the person is in old, whether they read it, and what it comes after.
 * @param {HTMLElement} old @param {string} id  its item’s
 */
const noteOf = (old, id) => ({ held: holding.get(id)?.now() ?? placeIn(old), after: itemBefore(old), read: isRead(old) });
/** Places noted before the page is built again, by item: the old block is gone by the time the new one is drawn. @type {Map<string, ReturnType<typeof noteOf>>} */
const leaving = new Map();
/** Notes the place in the review in node, an item on the page, as the page is about to be built again at once. @param {HTMLElement | undefined} node */
export function notePlace(node) {
  const old = /** @type {HTMLElement | null | undefined} */ (node?.matches('[data-block-item]') ? node : node?.querySelector('[data-block-item]'));
  const id = old?.dataset.blockItem;
  if (!old || !id || !drawnFrom.has(old)) return;
  leaving.set(id, noteOf(old, id));
  queueMicrotask(() => leaving.delete(id));
}

/**
 * Notes where the person is in the review now on the page for item, before it’s drawn again for a new block, and
 * returns what puts it back once node, the new block, has taken its place. A diagram or an image in the new block
 * sizes itself after that, and the page doesn’t anchor its scrolling (workbench.css), so the place is put back on
 * each change of the block’s size, their scroll added to it, until they click or press a key (MOVES). A repaint of
 * the same block holds nothing.
 * @param {any} item @param {HTMLElement} node @param {string} from  the text on the page @param {string} to  the text
 * now @returns {() => void}
 */
export function holdPlace(item, node, from, to) {
  const old = /** @type {HTMLElement | null} */ (document.querySelector(`[data-block-item="${CSS.escape(item.id)}"]`));
  drawnFrom.set(node, item.block);
  const redrawn = old && drawnFrom.has(old) && drawnFrom.get(old) !== item.block;
  const note = leaving.get(item.id) ?? (redrawn ? noteOf(old, item.id) : null);
  if (!note) return () => {};
  const { held, after, read } = note;
  if (!held) return () => holding.get(item.id)?.stop();
  const followed = held.box || from === to ? { ...held } : { ...held, line: followLines([{ line: held.line }], from, to)[0].line };
  const start = () => {
    holding.get(item.id)?.stop();
    // Moved to the end of the conversation (#92), it takes the person along only if it’s what they were reading.
    if (!node.isConnected || (!read && itemBefore(node) !== after)) return;
    const { place, now, box } = placer(node, followed);
    // Full screen, the browser’s own anchoring waits: what sized in the middle of a scroll was put back twice.
    const full = node.contains(box);
    if (full) box.style.overflowAnchor = 'none';
    const stop = () => {
      if (full) box.style.removeProperty('overflow-anchor');
      for (const el of sized) {
        sizes.unobserve(el);
        placing.delete(el);
      }
      for (const m of MOVES) removeEventListener(m, moved, true);
      removeEventListener('scroll', onScroll, true);
      if (holding.get(item.id)?.stop === stop) holding.delete(item.id);
    };
    const moved = (/** @type {Event} */ e) => harmless(e) || stop();
    /** A scroll of the box that holds the block: the place goes with the person’s. @param {Event} e */
    const onScroll = (e) => (e.target === box || (e.target === document && box === document.scrollingElement)) && place();
    // Put back now, before the person’s next wheel turn can land: full screen, the new box is at its top until then.
    // It lays the new block out, once; the observer’s first call comes before it’s painted, and puts back what sized.
    place();
    // What changes size as the draft sizes: the block, and full screen, what’s in its own box, fixed over the window,
    // while the block keeps its height in the conversation.
    const sized = [node, ...(full ? box.children : [])];
    for (const el of sized) {
      placing.set(el, () => (node.isConnected ? place() : stop()));
      sizes.observe(el);
    }
    for (const m of MOVES) addEventListener(m, moved, true);
    addEventListener('scroll', onScroll, { capture: true, passive: true });
    holding.set(item.id, { now, stop });
  };
  // After the block’s diagrams are drawn (review-preview.mjs), so it’s put back once, at the sizes they’re known to
  // take: a second scroll by the page in the next frame made Chromium drop a key’s steps on their way (#2243).
  return () => queueMicrotask(start);
}
