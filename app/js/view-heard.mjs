// A scroll the transcript hasn’t heard of yet, taken in before its event comes (#341), and the scroll box’s size it
// goes by. Moved from view-state.mjs at its size limit.

import { atEnd } from './view-geometry.mjs';

/** @typedef {import('./view-state.mjs').View} View */

/** The scroll box’s size, to tell a scroll from the browser keeping the view in a box that changed size. @param {Element} s */
export const sizeOf = (s) => `${s.clientWidth}x${s.clientHeight}`;
/**
 * A scroll the transcript hasn’t heard of yet: its event comes in the next frame, after this resize (#341). It moved
 * the anchor by that much, so the place to hold is there, not where the last scroll event left it. A box that changed
 * size (the window, the panel) moves the view itself, and that isn’t you: the anchor holds as before (#88).
 * @param {View} v @param {Element} s
 */
export function heard(v, s) {
  const unheard = s.scrollTop - v.lastTop;
  if (!v.anchor || Math.abs(unheard) < 1) return;
  if (sizeOf(s) !== v.size) return;
  // A move up that leaves the view at the end is the browser clamping it to an end that came up as what’s below
  // shrank, never you: a scroll up doesn’t reach the end (onScroll’s rule). The anchor holds (#712a).
  if (unheard < 0 && atEnd(s)) return;
  v.anchor = { key: v.anchor.key, at: v.anchor.at - unheard };
  if (v.hold) {
    v.hold.at -= unheard;
    v.hold.itemAt -= unheard;
  }
  v.lastTop = s.scrollTop;
  // Its event then looks like the transcript’s own scroll: onScroll still counts it as one the transcript didn’t make.
  v.heardYou = true;
}
