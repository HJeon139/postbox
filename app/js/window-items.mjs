// The transcript window’s item events (#866): an item added at the end, one moved there, and a stub taking a moved
// item’s place. Moved from window.mjs for size: each function takes the window.

import { kindOf } from './window-entry.mjs';
import * as windowShrink from './window-shrink.mjs';

/** A new item at the end: whether to mount it, which it is when the range already reaches the end. @param {any} w the window @param {any} it */
export function added(w, it) {
  const atEnd = w.to === w.total;
  w.indexOf.set(it.id, w.total);
  w.heights.push(kindOf(it));
  w.entry.ids.push(it.id);
  w.entry.kinds.push(kindOf(it));
  if (atEnd) w.to++;
  else w.paintBelow();
  w.scrolled();
  return atEnd;
}

/** An item moved to the end, its stub in its old place (item.move). @param {any} w the window @param {any} stub @param {any} it */
export function moved(w, stub, it) {
  restub(w, stub, it.id);
  return added(w, it);
}

/**
 * An item's stub takes its place, the item gone past the end of what's loaded (item-ranges.mjs, #1155).
 * @param {any} w the window @param {any} stub @param {string} id
 */
export function restub(w, stub, id) {
  const at = w.indexOf.get(id);
  if (at === undefined) return;
  w.indexOf.delete(id);
  w.indexOf.set(stub.id, at);
  w.entry.ids[at] = stub.id;
  w.entry.kinds[at] = kindOf(stub);
  w.heights.retype(at, kindOf(stub));
  windowShrink.dropMovedIsland(w, at, stub.id);
}
