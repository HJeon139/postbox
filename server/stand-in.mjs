// The stand-in for the person (#2590; designs/architecture/stand-in.md): in a room the person turned it on for, a wait
// on them that has run an hour, with the person away and nothing they said holding it, is decided in their place by one
// answer from a model, from their own past decisions. Once a minute, as the stall wake looks (server/stall-wakes.mjs).

import { STAND_IN_MIN_MS, STAND_IN_MS } from '../shared/stand-in.mjs';
import { httpError } from './helpers.mjs';
import { ask } from './stand-in-ask.mjs';
import { listenAway, personAt } from './stand-in-away.mjs';
import { record, recordTo } from './stand-in-record.mjs';
import { STAND_IN_LOOKBACK, stoppedByPerson, waitsIn, wordOf } from './stand-in-waits.mjs';
import { checkSuggestions, clearSuggestion } from './suggestions.mjs';

/** How often Postbox looks for rooms stuck on the person. */
const POLL_MS = 60_000;

/** Each runtime’s look, and the conversations with an ask under way. */
const polls = new WeakMap();
/** @type {WeakMap<object, Set<string>>} */
const asking = new WeakMap();

/** The hour, or a study’s shorter wait (POSTBOX_STAND_IN_AFTER_MS, at least a minute). */
export function standInAfter(env = process.env) {
  const ms = Number(env.POSTBOX_STAND_IN_AFTER_MS);
  return Number.isFinite(ms) && ms > 0 ? Math.max(STAND_IN_MIN_MS, ms) : STAND_IN_MS;
}

/** Looks once a minute until Postbox closes (runtime-close.mjs). @param {any} rt @param {string | null} file  stand-in.jsonl */
export function watchStandIn(rt, file) {
  if (polls.has(rt)) return;
  recordTo(rt, file);
  listenAway(rt);
  const poll = setInterval(() => {
    checkStandIn(rt);
    checkSuggestions(rt); // the same look suggests the person’s next reply (#2604)
  }, POLL_MS);
  rt.bus.on('item.added', ({ threadId }) => clearSuggestion(rt, threadId));
  poll.unref?.();
  polls.set(rt, poll);
}

/** Stops the look, as Postbox closes. @param {any} rt */
export function stopStandIn(rt) {
  clearInterval(polls.get(rt));
  polls.delete(rt);
}

/**
 * The person’s switch for a conversation (PATCH /api/threads/:id with `standIn`). A side or topic thread follows its
 * conversation’s, so only a conversation has one. @param {any} rt @param {string} threadId @param {unknown} on
 */
export function setStandIn(rt, threadId, on) {
  const t = rt.store.pending.thread(threadId);
  if (!t) throw httpError(404, 'That conversation doesn’t exist any more.');
  // Hosted, the person’s word isn’t yet read per person (designs/architecture/stand-in.md, “Not in it”).
  if (rt.config.hosted === true) throw httpError(409, 'The stand-in isn’t available on a hosted Postbox yet.');
  if (t.parentId) throw httpError(409, 'A thread follows its conversation’s stand-in: turn it on or off there.');
  if (typeof on !== 'boolean') throw httpError(422, 'standIn is true or false.');
  rt.threads.patch(threadId, { standIn: on });
  return rt.store.pending.thread(threadId);
}

/**
 * Whether the person turned the stand-in on for a thread’s conversation, for a turn’s facts: a published read, as what
 * goes into a prompt reads (tests/store-held-guard.test.mjs). @param {any} rt @param {string} threadId
 */
export function standInOn(rt, threadId) {
  const t = rt.s.threads[threadId];
  const c = t?.parentId ? rt.s.threads[t.parentId] : t;
  return c?.standIn === true && rt.config.hosted !== true;
}

/**
 * Asks about the oldest wait of each conversation with the stand-in on. Returns each ask’s promise, so a test awaits
 * them. @param {any} rt @param {number} [now] @param {{ after?: number }} [opts]
 */
export function checkStandIn(rt, now = Date.now(), { after = standInAfter() } = {}) {
  if (!rt.store.writable) return [];
  if (rt.config.hosted === true) return [];
  listenAway(rt);
  const threads = /** @type {any[]} */ (Object.values(rt.store.pending.threads()));
  const byParent = new Map();
  for (const t of threads) if (t.parentId) byParent.set(t.parentId, [...(byParent.get(t.parentId) ?? []), t]);
  const asks = [];
  for (const c of threads) {
    if (c.parentId || c.standIn !== true || asking.get(rt)?.has(c.id)) continue;
    const family = [c, ...(byParent.get(c.id) ?? [])];
    const run = lookAt(rt, c, family, now, after);
    if (run !== null) asks.push(run);
  }
  return asks;
}

/**
 * One conversation’s look: its oldest wait past the hour that the person hasn’t seen, held or asked about. The person’s
 * newest word is read only once a wait is past the hour, so a room that waits on no one costs O(agents).
 * @param {any} rt @param {any} c @param {any[]} family @param {number} now @param {number} after
 */
function lookAt(rt, c, family, now, after) {
  const ids = new Set(family.flatMap((x) => x.members ?? []));
  const sessions = [...ids].map((id) => rt.store.pending.session(id)).filter((/** @type {any} */ se) => se && !se.retiredFork);
  const lists = family.map((x) => ({ threadId: x.id, items: rt.store.pending.items(x.id) }));
  /** @type {import('./stand-in-waits.mjs').Word | null} */
  let read = null;
  const word = () => (read ??= wordOf(lists));
  // The person’s own word comes first (“Never against the person’s word”): a wait they have seen, by speaking in the
  // room since it began or within the hour, is theirs, and the next one is looked at; and while they have written or
  // answered anywhere in Postbox within the hour, they aren’t away. The hour is checked before any word is read. A failed
  // turn is no exception (designs/architecture/stand-in.md, “When a room is stuck on the person”).
  const wait = waitsIn(rt, { sessions, lists, word }, now, after).find(
    (w) => now - w.since >= after && now - personAt(rt) >= after && w.since > word().at && !taken(c, w),
  );
  if (!wait) return null;
  const base = { conversation: c.id, threadId: wait.threadId, wait: wait.kind, itemId: wait.item.id, agent: wait.se.handle, waitedMs: now - wait.since };
  const held = heldBy(c, word(), wait);
  take(rt, c, wait, word().at, !held);
  if (held) {
    record(rt, { ...base, at: now, outcome: 'held', why: held });
    return null;
  }
  const set = asking.get(rt) ?? new Set();
  asking.set(rt, set.add(c.id));
  return ask(rt, c, wait, lists, now, word().at)
    .catch((/** @type {any} */ e) => ({ at: Date.now(), outcome: 'failed', why: `The ask failed: ${e?.message ?? e}` }))
    .then((r) => record(rt, { ...base, ...r }))
    .finally(() => set.delete(c.id));
}

/** The most decisions in a row the stand-in makes in a room before the person speaks there again. */
export const RUN_MAX = 3;

/** Whether a wait was taken already: its item as it is now, or for a stop or a quiet end, the room’s quiet stretch. @param {any} c @param {any} w */
const taken = (c, w) => (w.kind === 'stop' || w.kind === 'end' ? c.standInQuiet === w.since : w.item.standInStamp === stampOf(w.item));

/**
 * Marks a wait taken, so it’s never asked about again, and counts a decision in the room’s run since the person’s word.
 * @param {any} rt @param {any} c @param {import('./stand-in-waits.mjs').Wait} w @param {number} wordAt @param {boolean} asks
 */
function take(rt, c, w, wordAt, asks) {
  if (w.kind === 'stop' || w.kind === 'end') rt.threads.patch(c.id, { standInQuiet: w.since });
  else rt.threads.patchItem(w.threadId, w.item.id, { standInStamp: stampOf(w.item) });
  if (!asks) return;
  const run = c.standInRun?.since === wordAt ? c.standInRun.n : 0;
  rt.threads.patch(c.id, { standInRun: { since: wordAt, n: run + 1 } });
}

/**
 * Why a wait is held by facts that need no judgment, or null: no word of the person’s to judge, a Stop they gave the agent, or as many decisions in
 * a row as the stand-in makes without them. Whether what they said holds it is the model’s to judge (stand-in-ask.mjs).
 * @param {any} c @param {import('./stand-in-waits.mjs').Word} word @param {import('./stand-in-waits.mjs').Wait} wait
 */
function heldBy(c, word, wait) {
  // With no word of theirs to read, whether they hold the work can’t be judged: it’s held, never guessed.
  if (!word.at) return `the person’s words weren’t found in the room’s last ${STAND_IN_LOOKBACK} items`;
  if (stoppedByPerson(wait.se)) return 'the person stopped this agent';
  if (c.standInRun?.since === word.at && c.standInRun.n >= RUN_MAX) return `the stand-in made ${RUN_MAX} decisions in a row without the person`;
  return null;
}

/** What a wait’s item looked like when the stand-in took it: a later change asks again. @param {any} it */
const stampOf = (it) =>
  JSON.stringify([it.revision ?? 1, it.reviews?.length ?? 0, it.answered ?? false, it.block?.steps?.map((/** @type {any} */ s) => s.state) ?? null]);
