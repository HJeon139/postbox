// This module jumps to an item in the same transcript from a moved-item stub (#49) or retired-app link (#193).
// It mounts the item if the window holds it off-page (#866), then uses `jumpTo` so late layout between
// here and the target doesn’t pull it away (#712).

import { answerControl } from './answer-control.mjs';
import { reach } from './open-threads.mjs';
import { jumpTo } from './view-jump.mjs';
import { mountFor } from './window-live.mjs';

/**
 * Brings the transcript's item into view and focuses what answers it, else the item. One the page hasn't loaded is
 * loaded first, with the range around it (#1155).
 * @param {Event} e  the click, on a control in the transcript @param {string} itemId
 */
export async function goToItem(e, itemId) {
  const box = /** @type {HTMLElement} */ (e.currentTarget).closest('.transcript');
  await reach(/** @type {HTMLElement | null} */ (box)?.dataset.thread, itemId);
  // An item the window holds off the page is mounted first (#866, W3).
  const node = mountFor(itemId) ?? box?.querySelector(`:scope > [data-key="${CSS.escape(itemId)}"]`);
  if (!(node instanceof HTMLElement)) return;
  jumpTo(node);
  answerControl(node).focus({ preventScroll: true });
}
