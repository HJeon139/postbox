// A review full screen, drawn again for an agent’s update, keeps its box on the page and takes the new content in it
// (#2243). The box is what scrolls, and the browser drops a scroll on its way (a fling, a drag, a key’s steps, a turn
// that has just begun) with the box it was on, even one only moved; its content can change under it.

import { keepBlockFocus } from './block-focus.mjs';
import { keepLive } from './md-enhance.mjs';
import { copyAttributes, graft, keepOnPage } from './review-graft.mjs';
import { drawnOn, textOf } from './review-mark.mjs';
import { keepMarks } from './review-preview.mjs';
import { FULL_CLOSED, fullIn } from './review-view.mjs';
import { jumpBack } from './view-jump.mjs';

const FULL = '.rv-box.rv-full';

/** Whether an item on the page has a review full screen. @param {Element | undefined} item */
export const hasFull = (item) => !!item?.querySelector(FULL);

/**
 * Makes old, an item on the page with a review full screen, look like next, the same item drawn again, around the
 * review’s box; says whether it did: not when either isn’t full screen.
 * @param {HTMLElement | undefined} old @param {HTMLElement} next
 */
export function redrawnFull(old, next) {
  const box = /** @type {HTMLElement | null | undefined} */ (old?.querySelector(FULL));
  const to = next.querySelector(FULL);
  if (!old || !box || !to) return false;
  const block = /** @type {HTMLElement} */ (box.closest('[data-block-item]'));
  const id = /** @type {string} */ (block.dataset.blockItem);
  const drawn = /** @type {HTMLElement} */ (to.closest('[data-block-item]'));
  // Focus goes back at once, or a key pressed before the next frame scrolls the page behind. A line’s button waits for
  // the frame, where it’s found by the line its text moved to (block-focus.mjs).
  const focused = /** @type {HTMLElement | null} */ (document.activeElement);
  const back = box.contains(focused) && focused?.dataset.line === undefined ? keepBlockFocus(id) : null;
  // Its place among the messages, which item-places.mjs sets on those the page adds: old stays, and takes next’s attributes.
  next.ariaPosInSet = old.ariaPosInSet;
  next.ariaSetSize = old.ariaSetSize;
  graft(old, next, box, to);
  copyAttributes(box, to);
  const gone = [...box.childNodes];
  keepMarks(id, () => box.append(...to.childNodes));
  keepLive(box, box);
  for (const n of gone) n.remove();
  keepOnPage(id, block);
  drawnOn(block, textOf(drawn));
  fullIn(box);
  back?.();
  return true;
}

/**
 * A review full screen that an update moves to the end stays where it is until it closes: moved, its box would lose the
 * person’s scroll. Then the page is built again, in order, around the review, which stays where it was on the screen,
 * with focus on its button: what was above it can be thousands of pixels from its new place (#2243). Past the loaded
 * messages, the line that says it moved is there instead (#2217).
 * @param {HTMLElement} el  the transcript @param {Map<string, HTMLElement>} nodes  its items, by id
 * @param {{ isMoved: () => boolean, rebuild: (id: string) => string | undefined }} page
 *   rebuild draws the page again around the review, or that line, and says which
 */
export function backInPlace(el, nodes, { isMoved, rebuild }) {
  el.addEventListener(FULL_CLOSED, (e) => {
    if (!isMoved()) return;
    const id = /** @type {HTMLElement} */ (e.target).dataset.blockItem ?? '';
    const top = nodes.get(id)?.getBoundingClientRect().top ?? 0;
    const there = nodes.get(rebuild(id) ?? '');
    if (!there) return;
    jumpBack(there, top);
    /** @type {HTMLElement} */ (there.querySelector('.rv-full-btn') ?? there).focus({ preventScroll: true });
  });
}
