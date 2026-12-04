// The transcript window taking a range the page loaded past an edge of its list (#2101, open-threads.mjs): the items
// join the window’s records where they are, ahead of the first or after the last, and nothing on the page is drawn
// again. Before, each range landed as a rebuild of the transcript, which drew every mounted item again in one task.
// And the next range is asked for ahead of need: while about a page of loaded items is still unmounted toward that
// edge, not once the view has reached the last of them. Each function takes the window, and nothing here reads the
// page but through it, so node can test it.

import { kindOf } from './window-entry.mjs';
import { MARGIN, PAGE } from './window-limits.mjs';

/**
 * How many loaded items may be left unmounted toward an edge before the range past it is asked for: a load’s worth,
 * so the next is on its way while the view crosses the last.
 */
export const AHEAD = PAGE;

/**
 * Each item’s place in the list, by its id, for a list that takes items at its start too: a Map, read and written as
 * one, whose places all move on by n when n items come in ahead, without a write to any of them.
 */
export class Places {
  /** @param {string[]} ids  the list’s ids, in order */
  constructor(ids) {
    /** @type {Map<string, number>} each id’s place, less how many came in ahead since */
    this.map = new Map(ids.map((id, i) => [id, i]));
    this.ahead = 0;
  }
  /** @param {string} id */
  get(id) {
    const at = this.map.get(id);
    return at === undefined ? undefined : at + this.ahead;
  }
  /** @param {string} id @param {number} i */
  set(id, i) {
    this.map.set(id, i - this.ahead);
  }
  /** @param {string} id */
  delete(id) {
    return this.map.delete(id);
  }
  /** n items came in ahead of every other. @param {number} n */
  shift(n) {
    this.ahead += n;
  }
}

/** A map keyed by an item’s place, with every place n further on. @template T @param {Map<number, T>} map @param {number} n */
function movedOn(map, n) {
  const entries = [...map];
  map.clear();
  for (const [i, v] of entries) map.set(i + n, v);
}

/** How many of the window’s items are compared with the list’s, spread evenly over it, its first and last among them. */
const SAMPLE = 32;

/**
 * Whether the list is the window’s own with only new items ahead of it or after it. The window’s ids follow its list
 * item by item (window-items.mjs: an item added, a stub in a moved item’s place), so a list that isn’t the window’s is
 * another range, placed over it: other items from end to end. So it compares a fixed number of places, the first
 * and the last among them, and costs the same however much the page has loaded, where a comparison of every id grew
 * with it (#2083’s bar: nothing on a live path grows with a room’s history). The list is longer than the window’s
 * (joined), by `ahead` when the new items come before.
 * @param {any} w the window @param {any[]} list @param {number} ahead  how many of the list’s items come before the window’s
 */
function sameItems(w, list, ahead) {
  const ids = w.entry.ids;
  const n = ids.length;
  const step = Math.max(1, Math.floor(n / SAMPLE));
  for (let i = 0; i < n; i += step) if (list[ahead + i].id !== ids[i]) return false;
  return list[ahead + n - 1].id === ids[n - 1];
}

/**
 * A range joined the list past one of its edges: the window takes its items in, and says whether it could. Above, the
 * spacer that stands in for them grows, and the view is moved by as much, so what you read stays where it is.
 * A range placed over the window’s (‘replace’: a jump, Home, a load of the latest again) is never joined: the
 * transcript is built again around where it goes.
 * @param {any} w the window @param {'before' | 'after' | 'replace'} how @param {any[]} list  the list as it is now
 * @param {(el: HTMLElement, px: number) => void} carry  scrolls the view by that much, its anchor kept (view-jump.mjs, carryView)
 */
export function joined(w, how, list, carry) {
  const n = list.length - w.total;
  if (how === 'replace' || n <= 0 || !w.el.isConnected || w.to <= w.from || !sameItems(w, list, how === 'before' ? n : 0)) return false;
  if (how === 'before') joinAhead(w, list.slice(0, n), carry);
  else joinAfter(w, list.slice(w.total));
  trimFar(w, how);
  // On from where it is: toward the edge it grew at, and the range after this one, if it’s wanted already.
  w.scrolled();
  return true;
}

/** @param {any} w the window @param {any[]} items  the range, which comes before every item the window had @param {(el: HTMLElement, px: number) => void} carry */
function joinAhead(w, items, carry) {
  const n = items.length;
  const kinds = items.map(kindOf);
  w.entry.ids.unshift(...items.map((it) => it.id));
  w.entry.kinds.unshift(...kinds);
  w.heights.unshift(kinds);
  w.indexOf.shift(n);
  for (let i = 0; i < n; i++) w.indexOf.set(items[i].id, i);
  movedOn(w.islands, n);
  movedOn(w.gaps, n);
  w.from += n;
  w.to += n;
  const first = /** @type {HTMLElement} */ (w.nodes.get(w.entry.ids[w.from]));
  const top = first.getBoundingClientRect().top;
  w.paintSpacers();
  const moved = first.getBoundingClientRect().top - top;
  if (Math.abs(moved) >= 1) carry(w.el, moved);
}

/** @param {any} w the window @param {any[]} items  the range, which comes after every item the window had */
function joinAfter(w, items) {
  for (const it of items) {
    w.indexOf.set(it.id, w.total);
    w.heights.push(kindOf(it));
    w.entry.ids.push(it.id);
    w.entry.kinds.push(kindOf(it));
  }
  w.paintBelow();
}

/**
 * Unmounts what’s mounted beyond the margin on the side away from the edge that grew, as the rebuild each range used to
 * land as left it: a range opened around the view. Without it, a long scroll kept every item up to the window’s
 * ceiling mounted, and each frame’s layout cost more for it (27 to 39 frames over 50 ms against 16 to 21, at 4x CPU
 * with agents streaming, #2101).
 * @param {any} w the window @param {'before' | 'after'} how
 */
function trimFar(w, how) {
  const reach = w.viewH() * MARGIN;
  const all = { items: w.size, elements: 0 };
  if (how === 'before') {
    const last = /** @type {HTMLElement} */ (w.nodes.get(w.entry.ids[w.to - 1]));
    const far = last.getBoundingClientRect().bottom - w.viewH() - reach;
    if (far > 0) w.dropBottom(far, all);
  } else {
    const first = /** @type {HTMLElement} */ (w.nodes.get(w.entry.ids[w.from]));
    const far = -first.getBoundingClientRect().top - reach;
    if (far > 0) w.dropTop(far, all);
  }
}

/**
 * Asks for the range past an edge the range has just grown toward, while fewer than AHEAD loaded items are left
 * unmounted there. Not above while the view follows the end (view-publish.mjs): a conversation that opens at its end
 * asks for nothing more, though its window mounts more of what’s loaded to fill the view and its margins, as a room
 * of one-line replies does at once (two loads for a room that opens, where one is enough).
 * @param {any} w the window @param {'before' | 'after'} side
 */
export function ahead(w, side) {
  if (side === 'before' && w.el.dataset.viewMode !== 'reading') return;
  const left = side === 'before' ? w.from : w.total - w.to;
  if (left < AHEAD) w.edges?.grow(side);
}
