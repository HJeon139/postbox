// Holds what would replace or move a control until a press ends, HOLD_MS at most: a press that ends on a new node
// isn’t a click. Callers: apps.mjs, a frame’s height, its mount after another’s check; thread.mjs, an
// app’s item for a new or picked version, its check’s result, retiring, an item a server event redraws, a reply’s
// words for a term; reactions.mjs; md-enhance.mjs, a diagram’s height; press-pictures.mjs, a loading picture’s size;
// md-slow-time.mjs, an SVG; projects-tab.mjs, a gone project (#2705, #2726, #2727, #2728, #2843). A running
// reply’s words and steps don’t wait (live-press.mjs). A press inside an app isn’t heard.

import { pressEnds, spaceStartsPress } from './dom.mjs';

/** What waits for the press to end, by what it’s for: a later wait for the same thing replaces the earlier one. */
const waiting = /** @type {Map<unknown, () => void>} */ (new Map());

const press = pressEnds(() => {
  const due = [...waiting.values()];
  waiting.clear();
  for (const fn of due) fn();
});

for (const type of ['pointerdown', 'mousedown']) addEventListener(type, press.start, { capture: true });
addEventListener('keydown', (e) => spaceStartsPress(e) && press.start(e), { capture: true });

/**
 * Runs fn now, or once the press that’s down ends.
 * @param {unknown} key  what it’s for: only the last fn given for a key runs  @param {() => void} fn
 */
export function afterPress(key, fn) {
  if (press.down()) waiting.set(key, fn);
  else fn();
}
