// A review’s threads on the page (#2217, designs/architecture/review-move.md, “The page”). Its item has the first page of
// them and the counts; the page keeps what it has of the rest here, in step by the threads each event names, and adds the
// pages it asks for as the person looks at what isn’t here (review-asks.mjs). An inline review has them all in its item.

import { PERSON } from '/shared/review-comments.mjs';
import { MISSING, over } from '/shared/review-wire.mjs';
import { client } from './client.mjs';

/**
 * What the page has of one review. size: how much of its journal that’s as of. whole: the draft has every thread here.
 * stale: threads the person writes in that finished on an older revision, whose place on the text now only the server
 * says. heard: events’ threads, until they’re drawn. said: the threads the person said something in since they were
 * last asked for; writing: those they write in. lists: each list of pages asked for, by its name (review-asks.mjs).
 * arrived: pages’ answers, until the item is as new as each. since: the size it last lost track at; an answer from before
 * that may be older than what’s here, so it’s asked again.
 * @typedef {{ next: string | null | undefined, asking: boolean, failed: string, first: Record<string, string | number>, once: boolean }} List  first: what asks for its first page; once: it’s all that’s asked for
 * @typedef {{ size: number, epoch: string, revision: number, whole: boolean, stale: Set<string>, threads: Map<string, any>, heard: any[],
 *   lost: number, said: Set<string>, writing: Set<string>, lists: Map<string, List>, arrived: any[], since: number, page: any, inline: any, drawn: any }} Hand
 */
/** @type {Map<string, Hand>} */
const hands = new Map();
/** @param {any} item @returns {Hand} */
const empty = (item) => ({
  size: -1,
  lost: 0,
  epoch: client.epoch,
  revision: item.revision ?? 1,
  whole: false,
  stale: new Set(),
  threads: new Map(),
  heard: [],
  said: new Set(),
  writing: new Set(),
  lists: new Map(),
  arrived: [],
  since: -1,
  page: null,
  inline: null,
  drawn: null,
});

client.on((/** @type {any} */ change) => {
  const hand = change.data?.journal && hands.get(change.data.id);
  if (!hand) return;
  hand.heard.push(change.data.journal);
  for (const t of change.data.journal.threads) if (t.said.some((/** @type {any} */ [, c]) => c.author === PERSON)) hand.said.add(t.id);
});

// ── The review as the page’s code reads it ──

/** @type {WeakMap<any, any>} */
const views = new WeakMap();
const isView = new WeakSet();
/**
 * A review’s item with the threads that are here in its block, and by revision in past. One object for as long as the item
 * is one, reading through to it: the page patches an item in place, and a review’s buttons and redraws hold on to it.
 * @param {any} item
 */
export function whole(item) {
  if (item.block?.type !== 'review' || isView.has(item)) return item;
  let view = views.get(item);
  if (!view) {
    // A copy of it ({ ...item }) has them too, as they are then.
    view = new Proxy(item, { get: (of, key) => (key === 'block' || key === 'past' ? composed(of)[key] : of[key]) });
    views.set(item, view);
    isView.add(view);
  }
  return view;
}

/**
 * The block and past with the threads that are here: the same objects until one of them, or the text, is another, which is
 * how the page knows an agent’s update from the person’s press (review-place.mjs). @param {any} item  the item itself
 */
function composed(item) {
  let hand = hands.get(item.id);
  if (!hand) hands.set(item.id, (hand = empty(item)));
  if (!item.review) {
    if (hand.inline?.block !== item.block) Object.assign(hand, empty(item), { inline: { block: item.block, past: item.past } });
    return item;
  }
  caughtUp(hand, item);
  const { drawn } = hand;
  if (drawn && drawn.from === item.block && drawn.was === item.past) return drawn;
  const threads = [...hand.threads.values()].sort((a, b) => a.n - b.n);
  const startedOn = (/** @type {number} */ revision) => threads.filter((t) => t.started === revision).map((t) => ({ id: t.id, ...t.at }));
  hand.drawn = {
    from: item.block,
    was: item.past,
    block: { ...item.block, threads },
    past: item.past?.map((/** @type {any} */ p) => ({ ...p, threads: startedOn(p.revision) })),
  };
  return hand.drawn;
}

/** Brings what’s here up to the item: by what its events said, or with a gap, by its first page. @param {Hand} hand @param {any} item */
function caughtUp(hand, item) {
  const { review } = item;
  const revision = item.revision ?? 1;
  if (hand.inline) Object.assign(hand, { ...fromInline(hand.inline), inline: null, size: 0, since: 0, page: null, drawn: null });
  if (hand.epoch !== client.epoch) otherHistory(hand, review);
  for (const heard of hand.heard) {
    if ((heard.from ?? 0) !== hand.size || heard.size > review.size) continue;
    for (const t of heard.threads) hand.threads.set(t.id, over(hand.threads.get(t.id), t));
    Object.assign(hand, { size: heard.size, drawn: null });
  }
  hand.heard = hand.heard.filter(({ size }) => size > hand.size);
  if (hand.size !== review.size) lostTrack(hand, review);
  if (hand.revision !== revision) {
    // No revision moves a finished thread, so where one the person writes in is now, only the server says.
    for (const id of hand.writing) if (['resolved', 'outdated'].includes(hand.threads.get(id)?.status)) hand.stale.add(id);
    hand.revision = revision;
  }
  tookPages(hand);
  if (hand.page === review) return;
  for (const t of review.first) hand.threads.set(t.id, over(hand.threads.get(t.id), t));
  Object.assign(hand, { page: review, whole: hand.whole || inDraft(hand, revision) >= review.counts.draft, drawn: null });
}

/** How many of the draft’s threads are here. @param {Hand} hand @param {number} revision */
function inDraft(hand, revision) {
  let n = 0;
  for (const t of hand.threads.values()) if (['open', 'addressed'].includes(t.status) || (t.started === revision && t.status !== 'deleted')) n++;
  return n;
}

/**
 * Adds the pages that came, once the item is as new as each: a thread that isn’t here, and the words of comments that
 * aren’t. One that’s here is as new as the events heard since, which name every thread they change, so its state stays;
 * a thread as it is now (`thread`) gives its place on the text now too. @param {Hand} hand
 */
function tookPages(hand) {
  hand.arrived = hand.arrived.filter((got) => got.epoch === hand.epoch && got.size >= hand.since && hand.lists.get(got.name) === got.asked);
  const ready = hand.arrived.filter((got) => got.size <= hand.size);
  if (!ready.length) return;
  hand.arrived = hand.arrived.filter((got) => got.size > hand.size);
  for (const got of ready) {
    hand.lost = Math.max(hand.lost, got.lost);
    for (const t of got.threads) {
      const held = hand.threads.get(t.id);
      const now = got.list.kind === 'thread' && got.size === hand.size;
      hand.threads.set(t.id, !held || now ? over(held, t) : withWords(held, t.said));
      // Where it is, read before a change heard since, is asked for again (review-asks.mjs, restNote).
      if (got.list.kind === 'thread' && (now || !held)) hand.stale.delete(t.id);
      else if (got.list.kind === 'thread') hand.stale.add(t.id);
    }
    if (got.list.kind === 'draft' && got.next === null) hand.whole = true;
  }
  hand.drawn = null;
}

/** A thread with the words of comments it had only places for. @param {any} held @param {[number, any][]} said */
function withWords(held, said) {
  if (!said.some(([i]) => held.comments[i] === MISSING)) return held;
  const comments = [...held.comments];
  for (const [i, c] of said) if (comments[i] === MISSING) comments[i] = c;
  return { ...held, comments };
}

/**
 * Postbox read its data again, and what it hadn’t saved is gone: another comment may be under the same number of a
 * thread, or size of the journal. So no words here are kept but those of a thread the person is writing in that the
 * first page doesn’t have. @param {Hand} hand @param {any} review
 */
function otherHistory(hand, review) {
  const known = new Set(review.first.map((/** @type {any} */ t) => t.id));
  const threads = new Map([...hand.threads].filter(([id]) => hand.writing.has(id) && !known.has(id)));
  Object.assign(hand, { epoch: client.epoch, size: -1, lost: 0, heard: [], arrived: [], lists: new Map(), threads });
}

/**
 * The page missed something: the first page is what’s so, with the words already here of its threads, and the threads the
 * person is writing in stay. Every page is asked for again. @param {Hand} hand @param {any} review
 */
function lostTrack(hand, review) {
  const known = new Set(review.first.map((/** @type {any} */ t) => t.id));
  const threads = new Map([...hand.threads].filter(([id]) => known.has(id) || hand.writing.has(id)));
  for (const id of hand.writing) if (!known.has(id)) hand.stale.add(id);
  Object.assign(hand, { threads, size: review.size, since: review.size, whole: false, lists: new Map(), page: null, drawn: null });
}

/** An inline review’s threads, as its first change moves them. @param {{ block: any, past?: any[] }} was */
function fromInline({ block, past = [] }) {
  const filed = new Map(past.flatMap((p) => (p.threads ?? []).map((/** @type {any} */ t) => [t.id, { started: p.revision, at: t }])));
  const now = past.length ? past.at(-1).revision + 1 : 1;
  const placeOf = ({ line, col, endLine, endCol }) => ({ line, col, endLine, endCol });
  const threads = (block.threads ?? []).map((/** @type {any} */ t, /** @type {number} */ n) => {
    const { started, at } = filed.get(t.id) ?? { started: now, at: t };
    return [t.id, { ...t, n, started, at: placeOf(at), count: t.comments.length }];
  });
  return { threads: new Map(threads) };
}

// ── What isn’t here ──

/** @param {any} item @returns {Hand | undefined} */
export const handOf = (item) => (item.review ? hands.get(item.id) : undefined);
/** Whether some of a review’s draft isn’t on the page: a thread of it, or one the person writes in. @param {any} item */
export function isMissing(item) {
  const hand = handOf(item);
  return Boolean(hand && (!hand.whole || hand.stale.size || [...hand.writing].some((id) => !hand.threads.has(id))));
}
/** The threads the person has said something in since this was last asked, or null for an inline review. @param {any} item @returns {string[] | null} */
export function saidSince(item) {
  const hand = handOf(item);
  if (!hand) return null;
  const said = [...hand.said];
  hand.said.clear();
  return said;
}
/** The threads the person is writing in, which stay whatever the page misses. @param {any} item @param {Set<string>} ids */
export function writesIn(item, ids) {
  const hand = handOf(item);
  if (hand) hand.writing = ids;
}

/** The controls’ counts while some of it isn’t here, from the review’s own. @param {any} item @returns {{ open: number, mine: number } | null} */
export function countsOf(item) {
  if (!isMissing(item)) return null;
  const { counts, waits } = item.review;
  return { open: counts.open, mine: Object.hasOwn(waits, PERSON) ? waits[PERSON].addressed : 0 };
}
