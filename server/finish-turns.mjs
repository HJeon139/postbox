// Postbox finishes before it stops (#2898; designs/architecture/live-update.md): the turns under way end by themselves,
// and no agent starts another from its inbox, so the next start gives what waits there and cuts nothing off. Asked for by
// `postbox --finish` (server/finish-command.mjs) and by an update (server/update/updates.mjs); Ctrl-C and SIGTERM still stop Postbox at once.

/** How often it looks whether the turns have ended, ms. */
const LOOK_MS = 250;

/**
 * The agents whose work a stop now would cut off, though it ends by itself: a turn, a background subagent, and a report a
 * live process still owes of ended work, whose turn its CLI is about to open. Not a turn on a host, which runs on there
 * through a restart (#120), nor what waits on the person’s card, which might be for hours: its request is made again after
 * the start. A subagent’s card (`process`) leaves its turn counted, which may be at work beside it.
 * @param {any} rt @returns {string[]} their sessions’ ids
 */
export function sessionsUnderWay(rt) {
  const cards = [...rt.permissionWaits.values()];
  const waiting = new Set(cards.filter((/** @type {any} */ w) => !w.process).map((/** @type {any} */ w) => w.sessionId));
  const turns = rt.running.all().filter((/** @type {any} */ t) => !t.remote && !waiting.has(t.sessionId));
  const ids = new Set(turns.map((/** @type {any} */ t) => t.sessionId));
  for (const [id, execution] of rt.running.executions) {
    const held = execution.control.holding?.() ?? {};
    const asking = cards.filter((/** @type {any} */ w) => w.process && w.sessionId === id).length;
    if (held.owed || held.subagents > asking) ids.add(id);
  }
  return [...ids];
}

/** The same agents, by their handles. @param {any} rt @returns {string[]} */
export const underWay = (rt) => sessionsUnderWay(rt).map((id) => rt.s.sessions[id]?.handle ?? id);

/**
 * Starts no turn from an inbox from now on, and settles once nothing is under way. What the person starts themself
 * isn’t held: a Send now to an idle agent, or a Retry with no inbox entry, starts at once and is waited for. There’s no
 * limit here: who asked for it stops Postbox when it has waited long enough, or ends the wait with `until`.
 * @param {any} rt @param {{ everyMs?: number, until?: () => boolean }} [o]
 */
export async function finishTurns(rt, { everyMs = LOOK_MS, until = () => false } = {}) {
  rt.running.finish();
  rt.store.tellStatus(); // Open pages need the reason inboxes stopped draining, even before the next message.
  while (!rt.closing && !until() && sessionsUnderWay(rt).length) await new Promise((r) => setTimeout(r, everyMs));
}
