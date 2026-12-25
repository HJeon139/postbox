// A running reply’s words, in windows of LIVE_TEXT.windowMs, each stored as one item.text, and the words held stored
// early: before a step goes to the page, before a part settles, when the words move to another part, before a child’s
// topic is named after the message, and at the turn’s end or stop (designs/architecture/live-progress.md, “Text in
// windows”).

import { LIVE_TEXT } from '../shared/limits.mjs';
import { onItemSettle } from './store-live.mjs';

/** The stores whose settling replies the turns’ words follow (watchSettles). */
const watched = new WeakSet();

/** A reply about to settle stores the words a running turn holds for it, before its patch. Once a store. @param {any} rt */
function watchSettles(rt) {
  if (watched.has(rt.store)) return;
  watched.add(rt.store);
  onItemSettle(rt.store, (_threadId, id) => {
    for (const turn of rt.running?.all?.() ?? []) if (turn.liveText?.itemId === id) storeText(rt, turn);
  });
}

/**
 * A delta of the turn’s words in a part: held until its window ends. Words in another part than those held store
 * those first. @param {any} rt @param {any} turn @param {string} itemId @param {string} delta
 */
export function liveText(rt, turn, itemId, delta) {
  watchSettles(rt);
  if (turn.liveText && turn.liveText.itemId !== itemId) storeText(rt, turn);
  if (turn.liveText) {
    turn.liveText.text += delta;
    return;
  }
  // A window opens with its first words, and its timer goes when they’re stored, at its end or early.
  const timer = setTimeout(() => storeText(rt, turn), LIVE_TEXT.windowMs);
  timer.unref?.();
  turn.liveText = { itemId, text: delta, timer };
}

/** The words held, stored as one item.text, as the window ends or early. @param {any} rt @param {any} turn */
export function storeText(rt, turn) {
  const words = turn.liveText;
  if (!words) return;
  clearTimeout(words.timer);
  turn.liveText = null;
  rt.store.emit('item.text', { threadId: turn.threadId, id: words.itemId, text: words.text });
}
