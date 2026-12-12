// Where a topic thread’s panel opens: at its end, as a conversation does, unless its newest item is a review. Then
// it opens at the review’s top, where reading it starts, not at its last comment (designs/review-experience.md; it
// opened 973 px past it, #2211). An address to a message goes to that message after this (needs-nav.mjs). A review
// shorter than the panel lands at the end either way, since the view can’t scroll past it.

import { itemIn } from './client.mjs';
import { jumpTo } from './view-jump.mjs';

/** The transcript’s items on the page. @param {HTMLElement} transcript */
const itemsIn = (transcript) => [...transcript.children].filter((n) => n instanceof HTMLElement && n.dataset.key);

/**
 * Opens the panel’s transcript at its newest review’s top, if it should, once its items are drawn: they load after
 * the panel mounts. @param {HTMLElement} transcript
 */
export function openAtReview(transcript) {
  if (itemsIn(transcript).length) return requestAnimationFrame(() => atReview(transcript));
  const drawn = new MutationObserver(() => {
    if (!itemsIn(transcript).length) return;
    drawn.disconnect();
    requestAnimationFrame(() => atReview(transcript));
  });
  drawn.observe(transcript, { childList: true });
}

/** @param {HTMLElement} transcript */
function atReview(transcript) {
  // One that draws nothing, such as a turn’s end with no words, isn’t the newest you see.
  const last = itemsIn(transcript).findLast((n) => !n.hidden);
  if (last && itemIn(transcript.dataset.thread, last.dataset.key)?.block?.type === 'review') jumpTo(last, 'start');
}
