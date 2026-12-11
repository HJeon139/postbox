// Where a topic thread’s panel opens: at its end, as a conversation does, unless its newest item is a review waiting
// on the person that’s taller than the panel. Then it opens at the review’s top, where reading it starts, not at its
// last comment (designs/review-experience.md, “Layout: a comment rail beside the draft”; it opened 973 px past it).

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
  const box = transcript.closest('.sp-body');
  const last = itemsIn(transcript).at(-1);
  // A review still waiting on the person has its review bar, with Submit review.
  if (!box || !last?.querySelector('.review-bar')) return;
  if (last.offsetHeight > box.clientHeight) jumpTo(last, 'start');
}
