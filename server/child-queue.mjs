// A cap on temporary agents at work at once on one computer (designs/architecture/child-sessions.md, “A cap on children
// at once”): at most 4 have a first turn running there, across every room (the owner, 17 December 2026), and the rest
// wait in order. On 17 December 2026 too many browser runs at once crashed macOS’s window server on this computer, and
// children that run `npm run check` or browser specs can do the same. Each host has its own cap, and each computer may
// set its own number (#2576): this one in Settings, a host in its host settings. A lowered cap stops no child at work.
//
// Only a first turn waits: a child already started keeps going, or one could wait on one that waits for it. A waiting
// child is in the room, with its worktree, its line and its row, and its task waits in its record until a place frees.
// Two never wait: Postbox’s own helper, which answers the person for a busy agent (busy-handover.mjs) and changes no
// files, and a waiting child that an @-mention wakes, since a mention always wakes its agent (the owner, 26 November
// 2026): its task goes first in that turn.

import { HELPERS_AT_ONCE } from '../shared/remote-settings.mjs';
import { children } from './child-grants.mjs';
import { hostOf } from './remote/placement.mjs';
import { whenWritable } from './store-wait.mjs';

/** Which computer a child runs on: its host, or this one. @param {any} persona */
const computerOf = (persona) => hostOf(persona) ?? '';

/**
 * How many temporary agents may have a first turn running at once on a computer: the number it sets, or 4.
 * @param {any} rt @param {string} computer  a host’s id, or '' for this one @returns {number}
 */
export function atOnceOn(rt, computer) {
  const set = computer ? rt.s.hosts?.[computer]?.settings?.helpersAtOnce : rt.s.settings?.helpersAtOnce;
  return Number.isInteger(set) ? set : HELPERS_AT_ONCE;
}

/** The cap on the computer a child runs on. @param {any} rt @param {any} persona */
export const atOnceFor = (rt, persona) => atOnceOn(rt, computerOf(persona));

/** Whether a child holds a place: its first turn is under way, or its task is on its way to one. @param {any} rt @param {{ se: any, persona: any }} c */
const holding = (rt, { se, persona }) =>
  !persona.child.queued &&
  !persona.child.firstTurnDone &&
  !rt.delivery.leaving.has(se.id) &&
  (rt.running.busy(se.id) || rt.delivery.waiting(se.id).some((/** @type {any} */ e) => e.source === 'task'));

/** The children that wait for a place, first come first. @param {any} rt */
const waiting = (rt) =>
  children(rt)
    .filter((c) => c.persona.child.queued && !rt.delivery.leaving.has(c.se.id))
    .sort((a, b) => a.persona.child.queued.at - b.persona.child.queued.at);

/** How many children hold a place on a computer. @param {any} rt @param {string} computer */
const heldOn = (rt, computer) => children(rt).filter((c) => computerOf(c.persona) === computer && holding(rt, c)).length;

/**
 * A new child’s task: sent now, or kept in its record until a place frees. Returns how many wait before it, or null when
 * it’s sent. @param {any} rt @param {any} se  the child’s session @param {any} persona  the child’s
 * @param {{ threadId: string, itemId?: string, text?: string, from: string }} task  its parent’s message, or Postbox’s words
 * @param {boolean} [now]  Postbox’s own helper, which answers the person and never waits @returns {number | null}
 */
export function sendTask(rt, se, persona, task, now = false) {
  const computer = computerOf(persona);
  const ahead = waiting(rt).filter((c) => computerOf(c.persona) === computer).length;
  if (now || (!ahead && heldOn(rt, computer) < atOnceOn(rt, computer))) {
    rt.delivery.send({ sessionId: se.id, source: 'task', ...task });
    return null;
  }
  rt.personas.markChild(persona.id, { queued: { ...task, at: Date.now() } });
  showWaiting(rt);
  return ahead;
}

/** Each waiting child’s line says how many are ahead of it. @param {any} rt */
function showWaiting(rt) {
  /** @type {Map<string, number>} */
  const ahead = new Map();
  for (const { persona } of waiting(rt)) {
    const computer = computerOf(persona);
    const n = ahead.get(computer) ?? 0;
    ahead.set(computer, n + 1);
    const { topicId, lineId } = persona.child;
    if (lineId && rt.store.pending.item(topicId, lineId)) rt.threads.patchItem(topicId, lineId, { state: 'waiting', ahead: n });
  }
}

/**
 * A place may have freed: the children that wait start, in order, while their computer has room. Called whenever a turn
 * ends or a child leaves, and at start. @param {any} rt
 */
export function startWaiting(rt) {
  if (rt.closing) return;
  if (!rt.store.writable) return void whenWritable(rt, () => startWaiting(rt)); // each start is the same, so one more is harmless
  let started = false;
  for (const { se, persona } of waiting(rt)) {
    const computer = computerOf(persona);
    if (heldOn(rt, computer) >= atOnceOn(rt, computer)) continue;
    startOne(rt, se, persona);
    started = true;
  }
  if (started) showWaiting(rt);
}

/**
 * A computer’s number raised: those waiting start now, not when some turn next ends (#2576). A lowered number starts
 * no one, so the same call holds for both. @param {any} rt
 */
export const listenCapRaised = (rt) =>
  rt.store.subscribe((/** @type {any} */ ev) => {
    if (ev.type === 'settings' || ev.type === 'host') queueMicrotask(() => startWaiting(rt));
  });

/**
 * A waiting child starts: its task is sent as of when it began to wait. `wake: false` when what woke it is sent again
 * after it, so the task leads the turn that takes them. @param {any} rt @param {any} se @param {any} persona
 * @param {{ wake?: boolean }} [o]
 */
function startOne(rt, se, persona, { wake = true } = {}) {
  const { at, ...task } = persona.child.queued;
  rt.personas.markChild(persona.id, { queued: null });
  const { topicId, lineId } = persona.child;
  if (lineId && rt.store.pending.item(topicId, lineId)) rt.threads.patchItem(topicId, lineId, { state: 'working', ahead: null });
  rt.delivery.send({ sessionId: se.id, source: 'task', ...task, at }, { wake });
}

/** An entry as it was sent, to send again behind another. @param {any} e */
const again = (e) => ({
  sessionId: e.sessionId,
  threadId: e.threadId,
  source: e.source,
  ...(e.itemId === undefined ? { text: e.text } : { itemId: e.itemId }),
  ...(e.message === undefined ? {} : { message: e.message }),
  ...(e.from === undefined ? {} : { from: e.from }),
  ...(e.about === undefined ? {} : { about: e.about }),
  at: e.at,
});

/**
 * An @-mention wakes a waiting child, as it wakes any agent: it starts now, past the cap. A turn takes the oldest entry
 * first, so what woke it is taken back and sent again behind its task, which then leads that turn, with a mention from the
 * same thread beside it. One with a retry id stays, since sending it again would find the one taken back. Added before
 * the inbox’s listeners (turn-end-listeners.mjs), so this is done before a turn takes entries.
 * @param {any} rt
 */
export const listenWokenWaiting = (rt) =>
  rt.bus.on('entry.waiting', (/** @type {any} */ { sessionId }) => {
    const se = rt.store.pending.session(sessionId);
    const persona = se && rt.store.pending.persona(se.personaId);
    if (!persona?.child?.queued || rt.delivery.leaving.has(sessionId)) return;
    const behind = rt.delivery.waiting(sessionId).filter((/** @type {any} */ e) => e.source !== 'task' && !e.retryId);
    for (const e of behind) rt.delivery.cancel(sessionId, e.id);
    startOne(rt, se, persona, { wake: false });
    showWaiting(rt);
    for (const e of behind) rt.delivery.send(again(e));
    rt.delivery.wake(sessionId);
  });

/** Its first turn has ended: it no longer holds a place (child-close.mjs, as a turn ends). @param {any} rt @param {any} persona */
export function firstTurnOver(rt, persona) {
  if (persona?.child && !persona.child.firstTurnDone && !persona.child.queued) rt.personas.markChild(persona.id, { firstTurnDone: true });
}
