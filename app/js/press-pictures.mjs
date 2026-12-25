// A picture still loading keeps the room it has while a press is down on the page (#2727): one whose height isn’t known
// before it arrives would move a control below it, and a press that ends after the move isn’t a click. As a press
// begins, each one still loading is held at its size until the press ends (after-press.mjs); one put in the page during
// the press isn’t. Imported once, for these listeners, by blocks.mjs.

import { afterPress } from './after-press.mjs';
import { spaceStartsPress } from './dom.mjs';

const PICTURES = 'img.md-img, .img-block img';

/** Holds each picture still loading at the size it has now, until the press that’s beginning ends. */
function hold() {
  for (const img of /** @type {NodeListOf<HTMLImageElement>} */ (document.querySelectorAll(PICTURES))) {
    // A pointer’s press comes as pointerdown and mousedown both: the first holds it.
    if (img.complete || img.style.height) continue;
    const { width, height } = img.getBoundingClientRect();
    img.style.width = `${width}px`;
    img.style.height = `${height}px`;
    afterPress(img, () => {
      img.style.width = '';
      img.style.height = '';
    });
  }
}

// This module imports after-press.mjs, whose listeners are added first, so its press is down by the time hold() runs.
for (const type of ['pointerdown', 'mousedown']) addEventListener(type, hold, { capture: true });
addEventListener('keydown', (e) => spaceStartsPress(e) && hold(), { capture: true });
