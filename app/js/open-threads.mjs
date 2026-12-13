// Loading a conversation’s items just in time (#1155): a transcript that opens loads the conversation’s latest items, one
// that scrolls past what’s loaded loads the next range, and a jump to an item loads the range around it first. The
// page holds items only of the conversations it shows (client.open), and its stream sends item events only for those.
// Each conversation’s loads run one after another, so a later one is placed after an earlier one.

import { positionOf } from '/shared/item-index.mjs';
import { client, reopen } from './client.mjs';
import { atEnd, fetchRange, forget, joining, landed, loading, place, placeAround, placeHead, placeTail, replaceAsked } from './item-ranges.mjs';
import { placedAt } from './page-place.mjs';
import { windowOn } from './window-flag.mjs';
import { PAGE } from './window-limits.mjs';
import { forgetWork } from './work-cache.mjs';

/** How many items are kept around each open ask, for ⌃J and the open-asks link: what the window mounts around one. */
const AROUND_ASK = 100;

/**
 * Each conversation’s last load that replaces its range, for whoever must wait for one (a view opening, a jump). A
 * load past an edge isn’t one: a jump doesn’t wait for it before it looks at what’s kept (#2101).
 * @type {Map<string, Promise<unknown>>}
 */
const queues = new Map();
/** Each conversation’s last load of any kind: the next one runs after it. @type {Map<string, Promise<unknown>>} */
const tails = new Map();

/**
 * Runs a load for a conversation after the ones before it; places its answer and tells the page, unless the
 * conversation was closed, or the state replaced (a resync, which loads its ranges itself), meanwhile.
 * The query is read when the load runs, if it's a function: null then loads nothing. Resolves why a load brought
 * nothing, when the server said: 'gone' for a 404, 'failed' for any other failure.
 * @param {string} threadId @param {string | (() => string | null)} query @param {'replace' | 'before' | 'after'} how
 */
function load(threadId, query, how) {
  const run = async () => {
    // A conversation deleted meanwhile has nothing to load: the server would answer 404.
    if (!client.open.has(threadId) || !client.state.threads[threadId]) return;
    const q = typeof query === 'function' ? query() : query;
    if (q === null) return;
    // A load past an edge says so before it starts, so Home, End and a jump needn’t wait for it (item-ranges.mjs).
    const turn = joining(client.ranges, threadId, how);
    const ranges = client.ranges;
    const range = loading(ranges, threadId);
    /** @type {'gone' | 'failed' | undefined} why there’s no answer: the server has no such item there (404), or the load failed */
    let refused;
    const answer = await fetchRange(threadId, q).catch((e) => {
      refused = e.status === 404 ? 'gone' : 'failed';
      return null;
    });
    // Closed meanwhile, and maybe opened again with a range of its own: this answer is for the range it was asked for.
    if (client.ranges !== ranges || !client.open.has(threadId) || ranges.get(threadId) !== range) return;
    // Home, End or a jump put kept items in the range’s place while this was in flight: it joins nothing, and says so.
    if (landed(range, how, turn)) return 'passed';
    if (!answer || (answer.epoch ?? client.epoch) !== client.epoch) {
      const r = ranges.get(threadId);
      if (r) r.loads = Math.max(0, r.loads - 1);
      return refused;
    }
    const stale = place(client.state, ranges, answer, how);
    client.emit({ type: 'range', data: { threadId, how } });
    if (stale) void load(threadId, `?limit=${PAGE}`, 'replace');
  };
  const over = replaceAsked(client.ranges, threadId, how);
  const next = (tails.get(threadId) ?? Promise.resolve()).then(run).finally(over);
  tails.set(threadId, next);
  if (how === 'replace') queues.set(threadId, next);
  return next;
}

/**
 * How many conversations whose last view closed stay warm: their range kept, and the stream still sending their item
 * events, so going back to one is as quick as on main, which held every item, with no load. Past it, the one closed
 * longest ago lets its items go. A view drawn again in the same task (an agent joining) is one of these too.
 */
const WARM = 3;
/** The warm conversations, the one closed longest ago first. @type {Set<string>} */
const warm = new Set();

/** Lets a conversation's items, range and loads go, and the stream stop sending its item events. @param {string} threadId */
function release(threadId) {
  warm.delete(threadId);
  client.open.delete(threadId);
  queues.delete(threadId);
  tails.delete(threadId);
  forget(client.state, client.ranges, threadId);
  forgetWork(client.state, threadId);
  reopen();
}

/** What waits for a conversation to open, told when a view opens it (reach). @type {Map<string, Set<(open: boolean) => void>>} */
const opening = new Map();

/**
 * A view of the conversation opened: the first loads its items (every one with the transcript window off, which mounts
 * them all), and the stream starts sending its item events; a warm one has them already. @param {string} threadId
 */
export function openThread(threadId) {
  const views = client.open.get(threadId) ?? 0;
  client.open.set(threadId, views + 1);
  for (const tell of opening.get(threadId) ?? []) tell(true);
  opening.delete(threadId);
  if (warm.delete(threadId) || views) return;
  reopen();
  // With its first items, if the range doesn't start there, and those around its open asks: Home, ⌃J and an agent's
  // open-asks link are in place before any key or click can reach them.
  const rest = `head=${PAGE}&asks=${AROUND_ASK}`;
  const latest = windowOn() ? `?limit=${PAGE}&${rest}` : '?limit=all';
  // Around where the person was, when the page loaded itself (page-place.mjs). Gone since, it opens as it would.
  const at = windowOn() ? placedAt(threadId) : null;
  if (!at) return void load(threadId, latest, 'replace');
  void load(threadId, `?around=${encodeURIComponent(at)}&limit=${PAGE}&${rest}`, 'replace').then((why) => why === 'gone' && load(threadId, latest, 'replace'));
}

/**
 * A view of the conversation closed: with the last, it stays warm, and the one closed longest ago past WARM lets its
 * items go. @param {string} threadId
 */
export function closeThread(threadId) {
  const views = (client.open.get(threadId) ?? 1) - 1;
  client.open.set(threadId, views);
  if (views > 0) return;
  warm.add(threadId);
  for (const id of warm) if (warm.size > WARM) release(id);
}

// A conversation deleted lets its items go at once, warm or not.
client.on((ch) => {
  if (ch.type === 'remove' && ch.data?.kind === 'thread' && warm.has(ch.data.id)) release(ch.data.id);
});

/** Loads an open conversation’s latest items again, in place of the range it holds. @param {string} threadId */
export async function refresh(threadId) {
  if (client.open.has(threadId)) await load(threadId, `?limit=${windowOn() ? PAGE : 'all'}`, 'replace');
}

/**
 * Opens a conversation and resolves once its first load has landed (or failed), for a view that mounts with its items,
 * as one the page holds already does: drawn empty first and filled a fetch later, it laid out twice and showed nothing
 * meanwhile (#1155). The caller closes it once the view has opened it too. @param {string} threadId
 */
export async function whenLoaded(threadId) {
  openThread(threadId);
  await queues.get(threadId);
}

/** Loads an open conversation’s first items, for Home, in place of the range it holds. @param {string} threadId */
export async function toFirst(threadId) {
  if (!client.open.has(threadId)) return;
  // The head kept since the conversation opened, when there's one: Home with no load.
  if (placeHead(client.state, client.ranges, threadId, client.seq)) {
    const anchor = client.state.items[threadId][0]?.id;
    client.emit({ type: 'range', data: { threadId, how: 'replace', anchor } });
  } else await load(threadId, `?first&limit=${PAGE}`, 'replace');
}

/**
 * Loads an open conversation’s newest items, for End, in place of the range it holds: the tail kept since Home, when
 * there's one, with no load, as main, which held every item, did. @param {string} threadId
 */
export async function toLast(threadId) {
  if (!client.open.has(threadId)) return;
  if (!placeTail(client.state, client.ranges, threadId, client.seq)) return refresh(threadId);
  const anchor = client.state.items[threadId].at(-1)?.id;
  client.emit({ type: 'range', data: { threadId, how: 'replace', anchor } });
}

/** Whether a conversation’s first load has landed, so an empty list means it has no items. @param {string} threadId */
export const loaded = (threadId) => Number.isFinite(client.ranges.get(threadId)?.seq ?? Number.POSITIVE_INFINITY);

/** Whether the server has items past the loaded range, above or below. @param {string} threadId @param {'before' | 'after'} side */
export function more(threadId, side) {
  const r = client.ranges.get(threadId);
  const list = client.state.items[threadId] ?? [];
  if (!r || !loaded(threadId) || !list.length) return false;
  return side === 'before' ? r.start > 0 : !atEnd(list, r);
}

/** @type {Set<string>} */
const growing = new Set();
/**
 * Loads the next range past an edge of what’s loaded, once at a time per edge. Resolves true when the load was let go
 * (Home, End or a jump put kept items in the range’s place meanwhile): the edge it was for is still to load, and the
 * window that asked must ask again, since nothing else will while the view sits at that edge, where a wheel fires no
 * scroll event (#2101’s review). @param {string} threadId @param {'before' | 'after'} side
 * @returns {Promise<boolean>}
 */
export async function grow(threadId, side) {
  const key = `${threadId}\n${side}`;
  if (growing.has(key) || !edgeQuery(threadId, side)) return false;
  growing.add(key);
  // The edge is read when the load runs: a load queued before it may replace the range (a reload, Home, a jump).
  const passed = await load(threadId, () => edgeQuery(threadId, side), side).finally(() => growing.delete(key));
  return passed === 'passed';
}

/**
 * The query for the range past an edge of what the page holds now, or null when there's nothing more there.
 * @param {string} threadId @param {'before' | 'after'} side
 */
function edgeQuery(threadId, side) {
  const list = client.state.items[threadId] ?? [];
  const edge = side === 'before' ? list[0] : list.at(-1);
  return edge && more(threadId, side) ? `?${side}=${encodeURIComponent(edge.id)}&limit=${PAGE}` : null;
}

/**
 * How long a jump is wanted: `still` says whether it is now, and `ended` resolves when it stops being wanted.
 * @typedef {{ still: () => boolean, ended: Promise<unknown> }} Wanted
 */

/** Wanted for `ms` from now: how long a jump waits for its conversation to open when it doesn’t say. @param {number} ms @returns {Wanted} */
function wantedFor(ms) {
  const end = Date.now() + ms;
  return { still: () => Date.now() < end, ended: new Promise((r) => setTimeout(r, ms)) };
}

/**
 * Resolves true when a view opens the conversation, false when the jump stops being wanted first. Told by openThread,
 * not looked for each frame: a jump that waited on a slow load asked for a frame 60 times a second for as long as it
 * took, and one more for each press (#2100’s review). @param {string} threadId @param {Wanted} wanted
 */
function opened(threadId, wanted) {
  if (client.open.has(threadId)) return true;
  if (!wanted.still() || !client.state.threads[threadId]) return false;
  return new Promise((done) => {
    const waiting = opening.get(threadId) ?? new Set();
    opening.set(threadId, waiting);
    const tell = (/** @type {boolean} */ open) => {
      waiting.delete(tell);
      done(open);
    };
    waiting.add(tell);
    void wanted.ended.then(() => tell(false));
  });
}

/**
 * Makes sure an item is loaded before a jump to it: waits for its conversation to open (a jump may navigate there
 * first), then loads the range around it if the page doesn’t hold it. It waits while the jump is wanted, with no bound
 * of its own: a thread of another room opens only once that room has loaded, and a slow load ran past a fixed 3 s,
 * leaving the jump to say the item wasn’t there (#2100). Resolves true once it’s held; 'gone' when the server has no
 * such item there; 'failed' when its load failed; false when the jump stopped being wanted.
 * @param {string | null | undefined} threadId @param {string} itemId @param {Wanted} [wanted]
 * @returns {Promise<boolean | 'gone' | 'failed'>}
 */
export async function reach(threadId, itemId, wanted = wantedFor(3000)) {
  if (!threadId) return false;
  const held = () => positionOf(client.state.items[threadId] ?? [], itemId) >= 0;
  if (!(await opened(threadId, wanted))) return false;
  await queues.get(threadId);
  if (held() || !client.open.has(threadId)) return held();
  // Kept since the conversation opened, around an ask or at an end: placed with no load.
  if (placeAround(client.state, client.ranges, threadId, itemId, client.seq)) {
    client.emit({ type: 'range', data: { threadId, how: 'replace', anchor: itemId } });
    return true;
  }
  const refused = await load(threadId, `?around=${encodeURIComponent(itemId)}&limit=${PAGE}`, 'replace');
  return held() || (refused ?? false);
}

// An item moved to an end the range holds, from a place it doesn’t: the latest range again (item-ranges.mjs).
client.on((ch) => {
  if (ch.type === 'range.stale') void load(ch.data.threadId, `?limit=${PAGE}`, 'replace');
});
