// The items the page holds of each open conversation (#1155): one contiguous range of its list, loaded from the server
// (/api/threads/:id/items) when the conversation opens and grown as you scroll or jump, never every item of every
// conversation. Pure: app/js/client.mjs applies the stream’s events through gate(), and app/js/open-threads.mjs loads.
//
// A range knows where it starts in the conversation, how many items the conversation has, and the seq its last load
// was as of: the stream’s events at or before that seq are in the load already. While a load is in flight, the item
// events the page hears for that conversation are kept, and those after the load’s seq are applied again once it lands,
// so nothing the page heard meanwhile is lost or applied twice.

import { itemOf, noteReplaced, positionOf } from '/shared/item-index.mjs';
import { apply } from '/shared/state.mjs';
import { heldCopy, keepAsks, keepHead, keepTail, keptTail } from './kept-items.mjs';

/**
 * @typedef {import('/shared/stored-types.mjs').Item} Item
 * @typedef {import('/shared/stored-types.mjs').State} State
 * @typedef {{ type: string, data: any, seq: number, applied: boolean }} Heard
 * @typedef {{ id: string, start: number, items: Item[] }} AskRange
 * @typedef {{ start: number, total: number, seq: number, loads: number, joins?: number, replaces?: number, turn?: number, heard: Heard[], beyond?: { items: Record<string, Item[]> }, head?: Item[], tail?: Item[], asks?: AskRange[], shown?: string }} Range
 * @typedef {{ threadId: string, seq: number, start: number, total: number, items: Item[], head?: Item[], asks?: AskRange[], epoch?: string }} Answer
 */

/** A conversation’s items from the server: the latest, or before, after or around an item. @param {string} threadId @param {string} [query] */
export async function fetchRange(threadId, query = '') {
  const r = await fetch(`/api/threads/${encodeURIComponent(threadId)}/items${query}`, { cache: 'no-store' });
  if (!r.ok) {
    const error = (await r.json().catch(() => ({}))).error ?? 'Postbox couldn’t load this conversation’s messages. Reload the page.';
    // With the status: a jump tells an item the server doesn’t have (404) from a load that failed (#2100).
    throw Object.assign(new Error(error), { status: r.status });
  }
  return /** @type {Promise<Answer>} */ (r.json());
}

/** Whether a range reaches the conversation’s newest item. @param {Item[]} list @param {Range} r */
export const atEnd = (list, r) => r.start + list.length >= r.total;

/**
 * What the page does with an item event for a conversation: apply it, or not (it’s in a load already, or names an item
 * the range doesn’t hold, which a load will bring as it is then), keep it apart (an item added past the range’s end,
 * keepBeyond), draw a moved item's stub where the item was and keep the item apart, as an add (an item moved past
 * the range's end, 'moved'), or load the latest range again (an item moved to an end the range holds, from a place it
 * doesn’t). Keeps the event while a load is in flight.
 * @param {State} state @param {Map<string, Range>} ranges @param {string} type @param {any} d @param {number} seq
 * @returns {'apply' | 'skip' | 'reload' | 'beyond' | 'moved'}
 */
export function gate(state, ranges, type, d, seq) {
  const r = ranges.get(d.threadId);
  if (!r) return 'skip';
  // Applied only where the range held its item: one a load in flight brings gets it again when the load lands.
  const held = type === 'item.add' || positionOf(state.items[d.threadId] ?? [], d.id) >= 0;
  // An item moved to the end, as the page held it before the move puts its stub in its place.
  const moving = type === 'item.move' ? heldCopy(state, r, d) : undefined;
  const verdict = judge(state, r, type, d, seq);
  if (r.loads > 0) r.heard.push({ type, data: d, seq, applied: verdict === 'apply' && held });
  keepBeyond(r, type, d, verdict, moving);
  keepHead(r, type, d);
  keepTail(r, type, d, moving);
  keepAsks(r, type, d);
  return verdict;
}

/**
 * Whether a load is in flight that kept items can’t be placed past: one that replaces the range, whose events they
 * would have to wait for. A load past an edge isn’t one. It’s in flight for most of a scroll up, now that the next
 * range is asked for ahead of need, and Home, End or a jump waited for it and for a load of their own behind it
 * (1,224 ms against 15, #2101). The kept items are current by their own events, so they’re placed at once, and the
 * load, asked for an edge the range no longer has, is let go when it lands (landed). A load that replaces the range
 * counts from when it’s asked for (replaceAsked), not from when it starts: one waiting its turn behind a load past an
 * edge would land after the kept items and put its own range back over them.
 * @param {Range} r
 */
const replacing = (r) => r.loads > (r.joins ?? 0) || (r.replaces ?? 0) > 0;
/**
 * A load that replaces a conversation’s range was asked for, and may wait its turn: it counts against kept items
 * until the returned function says it’s over, landed or not.
 * @param {Map<string, Range>} ranges @param {string} threadId @param {'replace' | 'before' | 'after'} how
 */
export function replaceAsked(ranges, threadId, how) {
  const r = ranges.get(threadId);
  if (!r || how !== 'replace') return () => {};
  r.replaces = (r.replaces ?? 0) + 1;
  return () => {
    r.replaces = Math.max(0, (r.replaces ?? 0) - 1);
  };
}
/** Kept items took the range’s place: a load past an edge that’s in flight was asked of a range that’s gone. @param {Range} r */
const turned = (r) => {
  r.turn = (r.turn ?? 0) + 1;
};
/**
 * A load is about to start: one past an edge is counted as such until its answer comes (landed), and takes the range’s
 * turn with it. @param {Map<string, Range>} ranges @param {string} threadId @param {'replace' | 'before' | 'after'} how
 */
export function joining(ranges, threadId, how) {
  const r = ranges.get(threadId);
  if (!r || how === 'replace') return 0;
  r.joins = (r.joins ?? 0) + 1;
  return r.turn ?? 0;
}
/**
 * A load’s answer came, or it failed. For one past an edge: whether the range it was asked of is gone, kept items
 * placed in its stead, so the answer is let go, with what was heard for it.
 * @param {Range} r @param {'replace' | 'before' | 'after'} how @param {number} turn  the range’s turn when it started (joining)
 */
export function landed(r, how, turn) {
  if (how === 'replace') return false;
  r.joins = Math.max(0, (r.joins ?? 0) - 1);
  if ((r.turn ?? 0) === turn) return false;
  r.loads = Math.max(0, r.loads - 1);
  if (!r.loads) r.heard = [];
  return true;
}

/**
 * Puts the kept head in place as the range, as a load of the first items would, with no load: says whether it could
 * (there's a head, and no load in flight whose events it would have to wait for, replacing). The range it replaces, if
 * it held the newest items, is kept as the tail, for End.
 * @param {State} state @param {Map<string, Range>} ranges @param {string} threadId @param {number} seq  the page's place
 */
export function placeHead(state, ranges, threadId, seq) {
  const r = ranges.get(threadId);
  if (!r?.head || replacing(r)) return false;
  const list = state.items[threadId] ?? [];
  const tail = atEnd(list, r) ? keptTail(list) : r.tail;
  state.items[threadId] = r.head;
  Object.assign(r, { start: 0, seq, head: undefined, tail });
  turned(r);
  return true;
}

/**
 * Puts the items kept around an item in place as the range, with no load, for a jump to it: the head or the tail when
 * they hold it, else the range kept around one of the asks. Says whether it could. The range it replaces is kept as the
 * tail, if it held the newest items, or the head, if it held the first.
 * @param {State} state @param {Map<string, Range>} ranges @param {string} threadId @param {string} itemId @param {number} seq
 */
export function placeAround(state, ranges, threadId, itemId, seq) {
  const r = ranges.get(threadId);
  if (!r || replacing(r)) return false;
  if (r.head && positionOf(r.head, itemId) >= 0) return placeHead(state, ranges, threadId, seq);
  if (r.tail && positionOf(r.tail, itemId) >= 0) return placeTail(state, ranges, threadId, seq);
  const ask = r.asks?.find((a) => positionOf(a.items, itemId) >= 0);
  if (!ask) return false;
  const list = state.items[threadId] ?? [];
  if (atEnd(list, r)) r.tail = keptTail(list);
  else if (r.start === 0) r.head = list;
  // A copy: the kept items stay current from their own events, and the range's from the state's.
  state.items[threadId] = structuredClone(ask.items);
  Object.assign(r, { start: ask.start, seq });
  turned(r);
  return true;
}

/**
 * Puts the kept tail back as the range, with no load, as End: says whether it could. The range it replaces, the first
 * items, is kept as the head again, for the next Home.
 * @param {State} state @param {Map<string, Range>} ranges @param {string} threadId @param {number} seq  the page's place
 */
export function placeTail(state, ranges, threadId, seq) {
  const r = ranges.get(threadId);
  if (!r?.tail || replacing(r)) return false;
  const list = state.items[threadId] ?? [];
  const head = r.start === 0 ? list : r.head;
  state.items[threadId] = r.tail;
  Object.assign(r, { start: r.total - r.tail.length, seq, tail: undefined, head, beyond: undefined });
  turned(r);
  return true;
}

/** How many of the items added past a range’s end it keeps apart: the latest, enough for a reply and what follows it. */
const BEYOND = 20;

/**
 * The items added past the range’s end while you read higher up, kept apart from its list (which stays one contiguous
 * run), and kept current by their own events, so the page counts them as unseen and still voices a reply as it
 * streams (#866). An item moved past the end while you read higher up is one of them too, as the page held it. A load
 * that reaches the end lets them go (place).
 * @param {Range} r @param {string} type @param {any} d @param {string} verdict @param {any} [moving]  the moved item
 */
function keepBeyond(r, type, d, verdict, moving) {
  let added = verdict === 'beyond' ? d.item : null;
  if (verdict === 'moved' && moving) added = { ...moving, ...d.patch };
  if (added) {
    const kept = ((r.beyond ??= { items: {} }).items[d.threadId] ??= []);
    kept.push(structuredClone(added));
    // The oldest goes, but not one the page still shows, full screen (showBeyond). A new list, since item-index.mjs
    // finds an item by its place in a list that only grows.
    const goes = kept[0].id === r.shown ? 1 : 0;
    if (kept.length > BEYOND) r.beyond.items[d.threadId] = kept.filter((_it, i) => i !== goes);
  } else if (r.beyond && type !== 'item.add' && itemOf(r.beyond.items[d.threadId] ?? [], d.id)) apply(r.beyond, type, d);
}

/** An item added past a conversation’s range, as it is now; undefined when there’s none. @param {Range | undefined} r @param {string} threadId @param {string} id */
export const beyondItem = (r, threadId, id) => itemOf(r?.beyond?.items[threadId] ?? [], id) ?? undefined;

/**
 * An item past a conversation’s range that the page still shows, as it is now: a review full screen that a revision
 * moved there stays on the page until it closes, so it’s kept for the next revision too (#2217).
 * @param {Range | undefined} r @param {string} threadId @param {string} id
 */
export function showBeyond(r, threadId, id) {
  const item = beyondItem(r, threadId, id);
  if (r && item) r.shown = id;
  return item;
}

/** @param {State} state @param {Range} r @param {string} type @param {any} d @param {number} seq @returns {'apply' | 'skip' | 'reload' | 'beyond' | 'moved'} */
function judge(state, r, type, d, seq) {
  if (seq && seq <= r.seq) return 'skip';
  const list = state.items[d.threadId] ?? [];
  const end = atEnd(list, r);
  if (type === 'item.add') {
    r.total++;
    return end ? 'apply' : 'beyond';
  }
  if (type !== 'item.move') return 'apply';
  // A move puts the item last and leaves a stub in its place: the conversation has one more (shared/state.mjs, moveItem).
  r.total++;
  return moveIn(list, end, d);
}

/**
 * An item moved to the newest point (item.move): applied where the range holds the end and the item; where it holds the
 * end but not the item, the latest range is loaded again; off the end, its stub takes its place, and the page draws it
 * there ('moved').
 * @param {Item[]} list @param {boolean} end @param {any} d @returns {'apply' | 'reload' | 'moved'}
 */
function moveIn(list, end, d) {
  const at = positionOf(list, d.id);
  if (end) return at < 0 ? 'reload' : 'apply';
  if (at >= 0) {
    list[at] = d.stub;
    noteReplaced(list, at);
  }
  return 'moved';
}

/** Starts a load for a conversation: its events are kept until it lands. @param {Map<string, Range>} ranges @param {string} threadId */
export function loading(ranges, threadId) {
  let r = ranges.get(threadId);
  if (!r) {
    r = { start: 0, total: 0, seq: Number.POSITIVE_INFINITY, loads: 0, heard: [] };
    ranges.set(threadId, r);
  }
  r.loads++;
  return r;
}

/**
 * Puts a load in place: in place of the range ('replace'), or joined to it above ('before') or below ('after'). Then
 * applies again the events heard since the load’s seq that it couldn’t hold: every one, for a replaced range; for a
 * joined one, those not applied to the range it had. A load from another history (an answer as of a seq the page passed
 * on another epoch) is the caller’s to refuse, and a joined one that doesn’t touch the range isn’t placed. Says whether
 * to load the latest range again.
 * @param {State} state @param {Map<string, Range>} ranges @param {Answer} answer @param {'replace' | 'before' | 'after'} how
 * @returns {boolean}
 */
export function place(state, ranges, answer, how) {
  const r = ranges.get(answer.threadId);
  if (!r) return false;
  r.loads = Math.max(0, r.loads - 1);
  const list = state.items[answer.threadId] ?? [];
  // A load past an edge joins only where it touches the range: one asked for an edge the range no longer has (a
  // replace landed first) would leave a hole in it. The latest range is loaded again instead.
  const touches = how === 'before' ? answer.start + answer.items.length === r.start : answer.start === r.start + list.length;
  if (how !== 'replace' && !touches) {
    if (!r.loads) r.heard = [];
    return true;
  }
  if (how === 'replace') {
    // A jump away from the end (reach(), ?around=) keeps the newest items it held as the tail, as placeAround does, so
    // End puts them back and latestItems still has the conversation's last messages (#1446). One that lands at the end
    // lets it go, below.
    if (list.length && atEnd(list, r)) r.tail = keptTail(list);
    state.items[answer.threadId] = answer.items.slice();
    Object.assign(r, { start: answer.start, total: answer.total, seq: answer.seq });
    // The first items, when they came with it, kept for Home with what was heard after the load's seq.
    if (answer.head) {
      r.head = answer.head.slice();
      for (const e of r.heard) if (e.seq > answer.seq) keepHead(r, e.type, e.data);
    }
    // And the items around the open asks, likewise.
    if (answer.asks) {
      r.asks = answer.asks;
      for (const e of r.heard) if (e.seq > answer.seq) keepAsks(r, e.type, e.data);
    }
  } else if (how === 'before') {
    const fresh = answer.items.filter((it) => positionOf(list, it.id) < 0);
    state.items[answer.threadId] = [...fresh, ...list];
    r.start -= fresh.length;
  } else {
    state.items[answer.threadId] = [...list, ...answer.items.filter((it) => positionOf(list, it.id) < 0)];
  }
  const again = r.heard.filter((e) => e.seq > answer.seq && (how === 'replace' || !e.applied));
  // A range that reaches the end has the newest items itself: what was kept of them apart goes.
  if (atEnd(state.items[answer.threadId], r)) Object.assign(r, { beyond: undefined, tail: undefined });
  if (!r.loads) r.heard = [];
  return replay(state, r, answer, again, how);
}

/**
 * Applies again what a load couldn’t hold. Each message added after the load’s seq was the conversation’s next in turn,
 * from the load’s total on, so it’s added where the range reaches that place. Says whether to load the latest range
 * again (an item moved to an end the range holds, from a place it doesn’t).
 * @param {State} state @param {Range} r @param {Answer} answer @param {Heard[]} again @param {'replace' | 'before' | 'after'} how
 * @returns {boolean}
 */
function replay(state, r, answer, again, how) {
  let next = answer.total;
  let reload = false;
  for (const e of again) {
    const list = state.items[answer.threadId];
    if (e.type === 'item.add') {
      if (how === 'replace') r.total++;
      if (how !== 'before' && r.start + list.length === next && positionOf(list, e.data.item.id) < 0) apply(state, e.type, e.data);
      next++;
    } else if (e.type === 'item.move') {
      // A move adds to the conversation's end as an add does, so the place of the next add counts it.
      if (how === 'replace') r.total++;
      const verdict = moveIn(list, r.start + list.length === next, e.data);
      if (verdict === 'apply') apply(state, e.type, e.data);
      reload ||= verdict === 'reload';
      next++;
    } else apply(state, e.type, e.data);
  }
  return reload;
}

/** Forgets a conversation the page closed: its items and its range. @param {State} state @param {Map<string, Range>} ranges @param {string} threadId */
export function forget(state, ranges, threadId) {
  ranges.delete(threadId);
  delete state.items[threadId];
}

/**
 * A conversation’s newest items as the page knows them, whatever range it shows (#1446 review): the range, when it
 * reaches the end; else the newest items kept as the tail; else those added past its end since.
 * @param {State} state @param {Range | undefined} r @param {string} threadId
 */
export function latestItems(state, r, threadId) {
  const list = state.items[threadId] ?? [];
  if (!r || atEnd(list, r)) return list;
  return r.tail ?? r.beyond?.items[threadId] ?? [];
}
