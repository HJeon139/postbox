// One wake for stalled work (#1746; designs/508/1746-waiting-states.md, “One wake for stalled work”). When a room’s line
// turns “Stalled”, open progress steps and nothing run for 10 minutes, Postbox wakes the agent that posted the oldest
// block with open steps, with a `check` entry as #1975’s wakes use. It goes to an agent, never the person, and once per
// block until the block changes: each wake is a paid turn while the person may be away. Functions take the Runtime first.

import { openSteps, roomLine, STALL_MS } from '../shared/room-line.mjs';

/** How often Postbox looks for a stalled room. */
const STALL_POLL_MS = 60_000;

/** What a block looked like when Postbox woke its agent for it: a wake waits for any change to its steps or title. @param {any} it */
const stampOf = (it) => JSON.stringify([it.block.title ?? '', it.block.steps.map((/** @type {any} */ s) => [s.id, s.state])]);

/** Each runtime’s look once a minute, and what it woke for: block id → stampOf. Kept here, not on the Runtime. */
const polls = new WeakMap();
/** @type {WeakMap<object, Map<string, string>>} */
const woken = new WeakMap();

/** Looks for stalled rooms once a minute, until Postbox closes (runtime-close.mjs). @param {any} rt */
export function watchStalls(rt) {
  if (polls.has(rt)) return;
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
  if (!woken.has(rt)) woken.set(rt, new Map());
  const threads = Object.values(rt.store.pending.threads());
  const sent = [];
  for (const t of threads) {
    if (t.parentId) continue; // a side or topic thread’s work is its conversation’s, read with it below
    const e = wakeFor(rt, [t, ...threads.filter((x) => x.parentId === t.id)], now);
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
  // Nothing has happened for 10 minutes before any item is walked: an active room costs nothing here.
  const lastAt = Math.max(0, ...lists.map((l) => l.items.at(-1)?.at ?? 0)) || null;
  const quick = roomLine({ sessions, schedules: rt.store.pending.schedules(), clocks: rt.store.state.clocks, lastAt, now });
  if (quick.kind !== 'quiet' || now - Math.max(lastAt ?? 0, ...sessions.map((/** @type {any} */ se) => se.finishedAt ?? 0)) < STALL_MS) return null;
  // The conversation’s own blocks first, then each child thread’s, oldest first within each.
  const open = lists.flatMap((l) => l.items.filter((/** @type {any} */ it) => openSteps(it) > 0).map((it) => ({ it, threadId: l.threadId })));
  const owner = (/** @type {any} */ it) => sessions.find((/** @type {any} */ se) => se.id === it.sessionId);
  const seen = /** @type {Map<string, string>} */ (woken.get(rt));
  const found = open.find(({ it }) => owner(it) && seen.get(it.id) !== stampOf(it));
  if (!found) return null;
  const next = found.it;
  seen.set(next.id, stampOf(next));
  const title = next.block.title || 'Progress';
  const minutes = Math.floor(STALL_MS / 60_000);
  const text = `Nothing in this room has run for ${minutes} minutes, and your progress block ‘${title}’ (${next.block.id}) still has open steps. Run the next one, close them with update_block, or say in the room who it waits on.`;
  return rt.delivery.send({ sessionId: next.sessionId, threadId: found.threadId, source: 'check', text: 'Stalled work', message: { kind: 'notice', text } });
}
