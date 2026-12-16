// Where a topic thread’s panel opens: at its end, as a conversation does, unless its newest item is a review. Then
// it opens at the review’s top, where reading it starts, not at its last comment (designs/review-experience.md; it
// opened 973 px past it, #2211). An address to a message goes to that message after this (needs-nav.mjs). A review
// shorter than the panel lands at the end either way, since the view can’t scroll past it.

import { itemIn } from './client.mjs';
import { INPUTS } from './scroll-input.mjs';
import { jumpBack, jumpTo } from './view-jump.mjs';

/** The transcript’s items on the page. @param {HTMLElement} transcript */
const itemsIn = (transcript) => [...transcript.children].filter((n) => n instanceof HTMLElement && n.dataset.key).map((n) => /** @type {HTMLElement} */ (n));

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
  const newest = () => itemsIn(transcript).findLast((n) => !n.hidden);
  const review = newest();
  if (!review || itemIn(transcript.dataset.thread ?? '', review.dataset.key ?? '')?.block?.type !== 'review') return;
  let current = review;
  // Still shorter than the panel, as before its diagram is drawn, the review leaves the view at its end, which then
  // follows it down as it grows. So each time it grows, it’s put at its top again, until the view holds it there or a
  // newer item comes (#2211). Once the person acts, it’s put back where it was as they did instead: what they see stays
  // where it is (#2217).
  /** @type {number | null} */
  let actedAt = null;
  const following = () => transcript.dataset.viewMode === 'following';
  const acted = () => {
    // Once the view reads, its own hold has the place (view-hold.mjs).
    if (!following()) return stop();
    actedAt = current.getBoundingClientRect().top;
  };
  const stop = () => {
    grown.disconnect();
    for (const e of INPUTS) removeEventListener(e, acted, true);
  };
  const toTop = () => {
    const now = newest();
    if (!now || now.dataset.key !== current.dataset.key || !transcript.isConnected || !following()) return stop();
    // Drawn anew, as for a comment, it’s still the one to open at.
    if (now !== current) {
      grown.disconnect();
      current = now;
      grown.observe(current);
    }
    if (actedAt === null) jumpTo(current, 'start');
    else jumpBack(current, actedAt);
  };
  const grown = new ResizeObserver(toTop);
  grown.observe(review);
  for (const e of INPUTS) addEventListener(e, acted, { capture: true, passive: true });
}
