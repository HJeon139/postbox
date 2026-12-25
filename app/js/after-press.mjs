// Holds what would replace or move a control until a press on the page ends, 3 seconds at most (HOLD_MS, dom.mjs): a
// press that ends on a new node isn’t a click. Its callers: apps.mjs, a frame’s reported height outside a review and its
// mount after another app’s check (#2705); thread.mjs, an app’s item drawn for its check’s result (#2705), an item drawn
// again whole for a server event, and a reply’s words drawn for a term (#2726); reactions.mjs, an item’s reaction buttons (#2726). Streaming
// words and a running reply’s steps don’t wait (live-press.mjs). A press inside an app’s frame isn’t heard here.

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
