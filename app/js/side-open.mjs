// Where a topic thread’s panel opens: at its end, as a conversation does, unless its newest item is a review waiting
// on the person. Then it opens at the review’s top, where reading it starts, not at its last comment
// (designs/review-experience.md, “Layout: a comment column beside the draft”; it opened 973 px past it). A review
// shorter than the panel lands at the end either way, since the view can’t scroll past it.

import { jumpTo } from './view-jump.mjs';

/** The transcript’s items on the page. @param {HTMLElement} transcript */
const itemsIn = (transcript) => [...transcript.children].filter((n) => n instanceof HTMLElement && n.dataset.key);

/**
 * Opens the panel’s transcript at its waiting review’s top, if it should, once its items are drawn: they load after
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
  const last = itemsIn(transcript).at(-1);
  // A review still waiting on the person has its review bar, with Submit review.
  if (last?.querySelector('.review-bar')) jumpTo(last, 'start');
}
