// A review’s threads on the page (#2217, designs/architecture/review-move.md, “The page”). Its item has the first page of
// them and the counts; the page keeps what it has of the rest here, in step by the threads each event names, and asks for
// the review whole once the person looks at something that isn’t here. An inline review has them all in its item.

import { PERSON } from '/shared/review-comments.mjs';
import { isPartial, over } from '/shared/review-wire.mjs';
import { client } from './client.mjs';
import { h } from './dom.mjs';

/**
 * What the page has of one review. size: how much of its journal that’s as of. whole: whether it’s all here. behind: a
 * thread here is on an older revision’s text. heard: events’ threads, until it’s drawn. said: the threads the person said
 * something in since they were last asked for; writing: those they write in. next: an answer newer than the item.
 * @typedef {{ size: number, epoch: string, revision: number, whole: boolean, behind: boolean, threads: Map<string, any>, heard: any[],
 *   lost: number, said: Set<string>, writing: Set<string>, asking: boolean, failed: string, next: any, page: any, inline: any, drawn: any }} Hand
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
  behind: false,
  threads: new Map(),
  heard: [],
  said: new Set(),
  writing: new Set(),
  asking: false,
  failed: '',
  next: null,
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
  if (hand.inline) Object.assign(hand, { ...fromInline(hand.inline), inline: null, size: 0, page: null, drawn: null });
  if (hand.epoch !== client.epoch) otherHistory(hand, review);
  if (hand.next && hand.next.size <= review.size) Object.assign(hand, { ...hand.next, next: null, whole: true, behind: false, page: null, drawn: null });
  // Kept while the whole review is asked for, and taken again over an older answer.
  for (const heard of hand.heard) {
    if ((heard.from ?? 0) !== hand.size || heard.size > review.size) continue;
    for (const t of heard.threads) hand.threads.set(t.id, over(hand.threads.get(t.id), t));
    Object.assign(hand, { size: heard.size, drawn: null });
  }
  hand.heard = hand.heard.filter(({ size }) => hand.asking || size > hand.size);
  if (hand.size !== review.size) lostTrack(hand, review);
  if (hand.revision !== revision) {
    // No revision moves a finished thread, so where one the person writes in is now, only the server says.
    const finished = [...hand.writing].some((id) => ['resolved', 'outdated'].includes(hand.threads.get(id)?.status));
    Object.assign(hand, { revision, behind: hand.behind || finished });
  }
  if (hand.page === review) return;
  for (const t of review.first) hand.threads.set(t.id, over(hand.threads.get(t.id), t));
  const { open, addressed, resolved, outdated } = review.counts;
  const all = hand.threads.size === open + addressed + resolved + outdated && ![...hand.threads.values()].some(isPartial);
  Object.assign(hand, { page: review, whole: hand.whole || all, drawn: null });
}

/**
 * Postbox read its data again, and what it hadn’t saved is gone: another comment may be under the same number of a
 * thread, or size of the journal. So no words here are kept but those of a thread the person is writing in that the
 * first page doesn’t have. @param {Hand} hand @param {any} review
 */
function otherHistory(hand, review) {
  const known = new Set(review.first.map((/** @type {any} */ t) => t.id));
  const threads = new Map([...hand.threads].filter(([id]) => hand.writing.has(id) && !known.has(id)));
  Object.assign(hand, { epoch: client.epoch, size: -1, lost: 0, next: null, heard: [], threads });
}

/**
 * The page missed something: the first page is what’s so, with the words already here of its threads, and the threads the
 * person is writing in stay. @param {Hand} hand @param {any} review
 */
function lostTrack(hand, review) {
  const known = new Set(review.first.map((/** @type {any} */ t) => t.id));
  const threads = new Map([...hand.threads].filter(([id]) => known.has(id) || hand.writing.has(id)));
  Object.assign(hand, { threads, size: review.size, whole: false, failed: '', page: null, drawn: null });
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

/** @param {any} item */
const handOf = (item) => (item.review ? hands.get(item.id) : undefined);
/** Whether some of a review isn’t on the page. @param {any} item */
export const isMissing = (item) => Boolean(handOf(item) && !handOf(item)?.whole);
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

/**
 * What a drawn review says of comments that aren’t here: nothing when it shows none of them, or that they’re loading, which
 * asks for them, or that they didn’t load. @param {any} item @param {{ threads: any[], past: boolean, isApp: boolean, threadId: string }} drawn
 *   threads: those the draft shows; past: an older revision is on screen; isApp: whose next region needs every one’s number
 */
export function restNote(item, { threads, past, isApp, threadId }) {
  const hand = handOf(item);
  if (!hand || (hand.whole && !hand.behind)) return null;
  if (hand.failed) return failedNote(item, threadId, hand.failed);
  const inDraft = threads.filter((t) => ['open', 'addressed'].includes(t.status) || t.started === (item.revision ?? 1)).length;
  // One that came back to the draft may have only what was just said in it.
  const begun = threads.every((t) => !t.comments[0]?.missing);
  const lacks = hand.behind || !begun || past || isApp || item.review.counts.draft > inDraft || [...hand.writing].some((id) => !hand.threads.has(id));
  if (!lacks) return null;
  queueMicrotask(() => askWhole(item, threadId));
  return h('p.small.dim.rv-rest', { role: 'status' }, 'Loading comments');
}

/** @param {any} item @param {string} threadId @param {string} why */
const failedNote = (item, threadId, why) =>
  h(
    'div.rv-rest',
    { role: 'alert' },
    h('span.small', `The rest of the comments didn’t load. ${why}`),
    h('button.btn.sm', { type: 'button', 'data-part': 'rest', onclick: () => askWhole(item, threadId, true) }, 'Try again'),
  );

/** What stands in a thread for the comments that aren’t here: why they didn’t load is under the draft. @param {any} item */
export const standIn = (item) => (handOf(item)?.failed ? 'These comments didn’t load' : 'Loading comments');

/** What a review’s journal lost, or nothing. @param {any} item */
export function lostNote(item) {
  const n = Math.max(item.review?.lost ?? 0, handOf(item)?.lost ?? 0);
  if (!n) return null;
  return h(
    'p.small.dim.rv-rest',
    `Postbox couldn’t read ${n} ${n === 1 ? 'entry' : 'entries'} of this review’s comments: their file was damaged or cut short. The rest is here.`,
  );
}

/** Draws a review again, as a change of its item does. @param {any} item @param {string} threadId */
const redraw = (item, threadId) => client.emit({ type: 'item.patch', data: { threadId, id: item.id, patch: {} } });

/** Asks for the whole review, once at a time; after it failed, only as the person tries again. @param {any} item @param {string} threadId @param {boolean} [again] */
export async function askWhole(item, threadId, again = false) {
  const hand = handOf(item);
  if (!hand || (hand.whole && !hand.behind) || hand.asking || hand.next || (hand.failed && !again)) return;
  Object.assign(hand, { asking: true, failed: '' });
  if (again) redraw(item, threadId);
  const { epoch } = client;
  try {
    const r = await fetch(`/api/threads/${threadId}/items/${item.id}/review`, { cache: 'no-store' });
    const got = await r.json().catch(() => null);
    if (!r.ok) throw new Error(got?.error ?? 'Postbox didn’t answer.');
    // Older than what was heard since: those events are still here. Newer than the item: it waits for that event.
    if (got.epoch === epoch)
      hand.next = { size: got.size, lost: got.lost, revision: got.revision, threads: new Map(got.threads.map((/** @type {any} */ t) => [t.id, t])) };
  } catch (e) {
    hand.failed = e instanceof TypeError ? 'Postbox didn’t answer.' : /** @type {Error} */ (e).message;
  }
  hand.asking = false;
  redraw(item, threadId);
}

/** The controls’ counts while some of it isn’t here, from the review’s own. @param {any} item @returns {{ open: number, mine: number } | null} */
export function countsOf(item) {
  if (!isMissing(item)) return null;
  const { counts, waits } = item.review;
  return { open: counts.open, mine: Object.hasOwn(waits, PERSON) ? waits[PERSON].addressed : 0 };
}
