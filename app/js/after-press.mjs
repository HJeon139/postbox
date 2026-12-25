// What changes an app’s height waits while a press is down on the page (#2705): its item drawn again for its check’s
// result, which puts the frame in its placeholder’s place, and, outside a review, the frame taking the height the app
// reports. Either moves what’s below, and a press that began on a control there and ends after the move isn’t a click to
// the browser. The panels hold their own repaint the same way (heldPaint, dom.mjs). A press inside an app’s frame isn’t
// heard here, so an app still grows as its own controls are used.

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
