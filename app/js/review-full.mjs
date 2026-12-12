// A review full screen, drawn again for an agent’s update, keeps its box on the page and takes the new content in it
// (#2243). The box is what scrolls, and the browser drops a scroll on its way (a fling, a drag, a key’s steps, a turn
// that has just begun) with the box it was on, even one only moved; its content can change under it.

import { keepBlockFocus } from './block-focus.mjs';
import { keepDiagrams } from './md-enhance.mjs';
import { copyAttributes, graft, keepOnPage } from './review-app.mjs';
import { standsIn } from './review-place.mjs';
import { keepMarks } from './review-preview.mjs';
import { fullIn } from './review-view.mjs';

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
  graft(old, next, box, to);
  copyAttributes(box, to);
  const gone = [...box.childNodes];
  keepMarks(id, () => box.append(...to.childNodes));
  keepDiagrams(box, box);
  for (const n of gone) n.remove();
  keepOnPage(id, block);
  standsIn(block, drawn);
  fullIn(box);
  back?.();
  return true;
}
