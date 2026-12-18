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
  const sent = [];
  for (const t of Object.values(rt.store.pending.threads())) {
    if (t.parentId) continue; // a side or topic thread’s work is its conversation’s
    const e = wakeFor(rt, t, now);
    if (e) sent.push(e);
  }
  return sent;
}

/** @param {any} rt @param {any} t @param {number} now */
function wakeFor(rt, t, now) {
  const sessions = (t.members ?? []).map((/** @type {string} */ id) => rt.store.pending.session(id)).filter((/** @type {any} */ se) => se && !se.retiredFork);
  const items = rt.store.pending.items(t.id);
  // Nothing has happened for 10 minutes before any item is walked: an active room costs nothing here.
  const lastAt = items.at(-1)?.at ?? null;
  const quick = roomLine({ sessions, schedules: rt.store.pending.schedules(), clocks: rt.store.state.clocks, lastAt, now });
  if (quick.kind !== 'quiet' || now - Math.max(lastAt ?? 0, ...sessions.map((/** @type {any} */ se) => se.finishedAt ?? 0)) < STALL_MS) return null;
  const open = items.filter((/** @type {any} */ it) => openSteps(it) > 0);
  const owner = (/** @type {any} */ it) => sessions.find((/** @type {any} */ se) => se.id === it.sessionId);
  const seen = /** @type {Map<string, string>} */ (woken.get(rt));
  const next = open.find((/** @type {any} */ it) => owner(it) && seen.get(it.id) !== stampOf(it));
  if (!next) return null;
  seen.set(next.id, stampOf(next));
  const title = next.block.title || 'Progress';
  const minutes = Math.floor(STALL_MS / 60_000);
  const text = `Nothing in this room has run for ${minutes} minutes, and your progress block ‘${title}’ (${next.block.id}) still has open steps. Run the next one, close them with update_block, or say in the room who it waits on.`;
  return rt.delivery.send({ sessionId: next.sessionId, threadId: t.id, source: 'check', text: 'Stalled work', message: { kind: 'notice', text } });
}
