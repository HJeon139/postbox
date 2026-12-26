// Holds what would replace or move a control until a press ends, HOLD_MS at most (dom.mjs): a press that ends on a
// new node isn’t a click. Callers: apps.mjs, a frame’s height outside a review, its mount after another app’s check
// (#2705); thread.mjs, an app’s item for its check, an item redrawn for a server event, a reply’s words for a term
// (#2705, #2726); reactions.mjs, reaction buttons (#2726); md-enhance.mjs, a diagram’s height; press-pictures.mjs, a
// loading picture’s size; md-slow-time.mjs, showing an SVG (#2727). Streaming words and a running reply’s steps
// don’t wait (live-press.mjs). A press in an app’s frame isn’t heard.

import { pressEnds, spaceStartsPress } from './dom.mjs';

/** What waits for the press to end, by what it’s for: a later wait for the same thing replaces the earlier one. */
const waiting = /** @type {Map<unknown, () => void>} */ (new Map());

const press = pressEnds(() => {
  const due = [...waiting.values()];
  waiting.clear();
  for (const fn of due) fn();
});

for (const type of ['pointerdown', 'mousedown']) addEventListener(type, press.start, { capture: true });
addEventListener('keydown', (e) => spaceStartsPress(e) && press.start(), { capture: true });

/**
 * Runs fn now, or once the press that’s down ends.
 * @param {unknown} key  what it’s for: only the last fn given for a key runs  @param {() => void} fn
 */
export function afterPress(key, fn) {
  if (press.down()) waiting.set(key, fn);
  else fn();
}
