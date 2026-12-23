// One wake for stalled work (#1746; designs/508/1746-waiting-states.md, “One wake for stalled work”). When a room’s line
// turns “Stalled”, open progress steps and nothing run for 10 minutes, Postbox wakes the agent that posted the oldest
// block with open steps, with a `check` entry as #1975’s wakes use. A review that waits on its author, sent back by the
// person or an agent reviewer, wakes that author the same way once nothing has run for 10 minutes (#2586). It goes to an
// agent, never the person, and once per block until the block changes, every review stalled on one author in one wake: each wake is a paid turn while the person may be
// away. Functions take the Runtime first.

import { markedItemsOf } from '../shared/marked-items.mjs';
import { roomLine, STALL_MS } from '../shared/room-line.mjs';
import { standsText } from './review-stands.mjs';

/** How often Postbox looks for a stalled room. */
const STALL_POLL_MS = 60_000;

/** What a block looked like when Postbox woke its agent for it: a wake waits for any change to its steps or title. @param {any} it */
const stampOf = (it) => JSON.stringify([it.block.title ?? '', it.block.steps.map((/** @type {any} */ s) => [s.id, s.state])]);

/**
 * What a review looked like when Postbox woke its author for it: a wake waits for a new revision or a new review entry,
 * so the same request wakes its author once, and a request made again after the person answers can wake it again. @param {any} it
 */
const reviewStampOf = (it) => JSON.stringify(['review', it.revision ?? 1, it.reviews?.length ?? 0]);

/** @typedef {{ it: any, threadId: string, stamp: string }} Work  an item a stalled room could wake its agent for */

/** Each runtime’s look once a minute, and when it started. */
const polls = new WeakMap();
/** @type {WeakMap<object, number>} */
const startedAt = new WeakMap();

/** Timestamp of the newest item in `items` that isn’t a stopped agent reply. @param {any[]} items */
function lastActiveAt(items) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (!(it.kind === 'agent' && it.status === 'stopped')) return it.at ?? 0;
  }
  return 0;
}

/** Looks for stalled rooms once a minute, until Postbox closes (runtime-close.mjs). @param {any} rt */
export function watchStalls(rt) {
  if (polls.has(rt)) return;
  startedAt.set(rt, Date.now());
  const poll = setInterval(() => checkStalls(rt), STALL_POLL_MS);
  poll.unref?.();
  polls.set(rt, poll);
}

/** Stops the look, as Postbox closes. @param {any} rt */
export function stopStalls(rt) {
  clearInterval(polls.get(rt));
  polls.delete(rt);
}

/**
 * Wakes the owner of each stalled room’s oldest open block it hasn’t woken anyone for. Returns the entries it sent.
 * Exported so deterministic tests pass `now` rather than wait. @param {any} rt @param {number} [now]
 */
export function checkStalls(rt, now = Date.now()) {
  if (!rt.store.writable) return [];
  const threads = Object.values(rt.store.pending.threads());
  const byParent = new Map();
  for (const t of threads) {
    const pid = t.parentId || '';
    let list = byParent.get(pid);
    if (!list) byParent.set(pid, (list = []));
    list.push(t);
  }
  const sent = [];
  for (const t of byParent.get('') ?? []) {
    const e = wakeFor(rt, [t, ...(byParent.get(t.id) ?? [])], now);
    if (e) sent.push(e);
  }
  return sent;
}

/**
 * A conversation and its side and topic threads, read as one room: an open block or a reply in any of them counts, and
 * the wake goes to the thread its block is in. @param {any} rt @param {any[]} family  the conversation first @param {number} now
 */
function wakeFor(rt, family, now) {
  const ids = new Set(family.flatMap((x) => x.members ?? []));
  const sessions = [...ids].map((id) => rt.store.pending.session(id)).filter((/** @type {any} */ se) => se && !se.retiredFork);
  const lists = family.map((x) => ({ threadId: x.id, items: rt.store.pending.items(x.id) }));
  // Nothing has happened for 10 minutes before any item is walked: an active room, or one already stalled before
  // startup, costs nothing here. A turn the person stopped doesn’t count as activity that lifts another’s Stop hold.
  const lastAt = Math.max(0, ...lists.map((l) => l.items.at(-1)?.at ?? 0)) || null;
  const lastActive = Math.max(0, ...lists.map((l) => lastActiveAt(l.items)));
  const activeFinished = (/** @type {any} */ se) => (se.stoppedAt && se.stoppedAt >= (se.finishedAt ?? 0) ? 0 : (se.finishedAt ?? 0));
  const last = Math.max(lastAt ?? 0, ...sessions.map((/** @type {any} */ se) => se.finishedAt ?? 0));
  const activity = Math.max(lastActive, ...sessions.map(activeFinished));
  const quiet = now - last;
  const booted = startedAt.get(rt);
  const quick = roomLine({ sessions, schedules: rt.store.pending.schedules(), clocks: rt.store.state.clocks, lastAt, now });
  if (quick.kind !== 'quiet' || quiet < STALL_MS || (booted !== undefined && last + STALL_MS <= booted)) return null;
  const owner = (/** @type {any} */ it) => {
    const se = sessions.find((/** @type {any} */ s) => s.id === it.sessionId);
    return se && !(se.stoppedAt && se.stoppedAt >= activity) ? se : null;
  };
  // A block with open steps first, one per wake; else every review stalled on one author, in one wake: each is a paid turn.
  const due = (/** @type {Work} */ w) => Boolean(owner(w.it)) && w.it.stallWakeStamp !== w.stamp;
  const block = openBlocks(lists).find(due);
  const reviews = block ? [] : sentBack(lists).filter(due);
  const batch = block ? [block] : reviews.filter((w) => w.it.sessionId === reviews[0]?.it.sessionId);
  if (!batch.length) return null;
  for (const w of batch) rt.threads.patchItem(w.threadId, w.it.id, { stallWakeStamp: w.stamp });
  const text = block
    ? blockText(block.it)
    : reviewsText(
        rt,
        batch.map((w) => w.it),
      );
  return rt.delivery.send({
    sessionId: batch[0].it.sessionId,
    threadId: batch[0].threadId,
    source: 'check',
    text: 'Stalled work',
    message: { kind: 'notice', text },
  });
}

/** How every stall wake begins. */
const QUIET = `Nothing in this room has run for ${Math.floor(STALL_MS / 60_000)} minutes`;

/**
 * The progress blocks with open steps, the conversation’s first and oldest first within each thread, from the mark
 * index, never a walk of the items. @param {{ threadId: string, items: any[] }[]} lists @returns {Work[]}
 */
const openBlocks = (lists) => lists.flatMap(({ threadId, items }) => markedItemsOf(items, 'progress').map((it) => ({ it, threadId, stamp: stampOf(it) })));

/** The reviews that wait on their author, in the same order, from their mark index. @param {{ threadId: string, items: any[] }[]} lists @returns {Work[]} */
const sentBack = (lists) =>
  lists.flatMap(({ threadId, items }) => markedItemsOf(items, 'authorTurn').map((it) => ({ it, threadId, stamp: reviewStampOf(it) })));

/** The wake for a progress block. @param {any} it */
const blockText = (it) =>
  `${QUIET}, and your progress block ‘${it.block.title || 'Progress'}’ (${it.block.id}) still has open steps. Run the next one, close them with update_block, or say in the room who it waits on.`;

/** The wake for one author’s stalled reviews, each with where it stands and how to hand it back. @param {any} rt @param {any[]} its */
function reviewsText(rt, its) {
  const named = (/** @type {any} */ it) => `‘${it.block.title || 'Review'}’ (${it.block.id})`;
  const stands = (/** @type {any} */ it) => standsText(rt.store, it, it.handle);
  if (its.length === 1) return `${QUIET}, and your review ${named(its[0])} hasn’t changed since it came back to you. ${stands(its[0])}`;
  const each = its.map((it) => `${named(it)}: ${stands(it)}`);
  return [`${QUIET}, and ${its.length} of your reviews haven’t changed since they came back to you.`, ...each].join('\n\n');
}
