// A final reply’s @-mentions become entries in the inbox of each agent they name (designs/architecture/services.md,
// “Delivery and Turns, built as the inbox”; designs/rooms-at-scale.md, “Which mention wakes”). The root listens to
// item.final with it, so a mention is handed over once its message is whole, never mid-stream (#834), and in place of
// the wakes the end of a turn made. Each mention still goes through agentWake (server/side-threads.mjs), which stops
// the chain at its cap (#1623) and asks the person, on a card, to add an absent agent until Asks replaces it.
// Functions take the Runtime first, as waiting code does until Turns is a service.

import { EVERY_AGENT } from '../shared/limits.mjs';
import { inResultOnly } from './child-waits.mjs';
import { copiedLine } from './copied-line.mjs';
import { mentionedIn, wakeEach } from './room-mentions.mjs';

/**
 * The entries a final item’s mentions make: only an agent’s reply from a turn Postbox ran (not one mirrored from a
 * terminal, not a shell command’s output), and none from a summary’s turn, which wakes no one (#225). A reply doesn’t go
 * back to the agent that wrote it, nor to one the failed reply a Retry answers already woke (#485). A reply settled
 * while its turn ends waits for that end to wake anyone (`wake: false`), so a failed reply’s entry reads its error.
 * @param {any} rt @param {{ threadId: string, item: any }} final
 */
export function mentionEntries(rt, { threadId, item }) {
  if (item.kind !== 'agent' || item.via === 'terminal' || !item.turnId || !item.sessionId) return;
  // A reply the person stopped hands nothing over, as a stopped turn woke no one before.
  if (item.status === 'stopped') return;
  // A reply a restart or an outage left without its turn wakes no one, as before.
  const turn = rt.running.turnFor(item.sessionId, item.turnId);
  if (!turn || turn.summarizeTo) return;
  const se = rt.store.pending.session(item.sessionId);
  if (!se) return;
  // A host turn that goes on after its link was lost hands over when it ends, from the replies its replay posts.
  if (turn.endErr && (turn.endErr.remote || se.remoteTurn?.state === 'lost')) return;
  const live = rt.running.turnOf(item.sessionId) === turn;
  // Where it spoke: a topic thread, else the conversation (agentWake takes null for the session’s own thread).
  const replyIn = threadId !== se.threadId ? threadId : null;
  // Each mention after the first reuses the message the first went out as: a reply in an old side thread posts it once.
  let said = item.id;
  const { named, all, handles } = mentionedIn(rt, se.threadId, item.text, copiedLine(rt, se));
  const others = handles.filter((h) => h.toLowerCase() !== se.handle.toLowerCase() && !inResultOnly(rt, se, h));
  if (!others.length) return;
  // It named an agent, so it doesn’t go back to the one that woke it (reply-back.mjs), whether or not this wakes it.
  turn.named = true;
  // And a reply of its own named one, which open_topic and a review don’t set: the reply-form checks read it (#1695).
  turn.addressed = true;
  const keyOf = replayKeys(turn, { named, all });
  const fresh = others.filter((h) => !turn.woken.includes(h));
  wakeEach(rt, { threadId, itemId: item.id, all }, fresh, (h) => {
    const opts = { replyIn, fromTurnId: turn.id, itemId: said, prose: true, wake: live, retryId: keyOf(h) };
    const r = rt.agentWake(se.id, h, item.text, opts);
    if (r.itemId) said = r.itemId;
    if (r.ok || r.waiting) turn.mentioned = [...new Set([...(turn.mentioned ?? []), h])];
    else rt.sessions.tell(se.id, `Your mention of @${h} woke no one: ${r.message}`);
    return r.ok;
  });
}

/**
 * The retry ids of a host turn’s mentions (#1138’s class): a turn replayed from its start after a restart posts its
 * replies again, as new items, so its n-th mention of an agent is keyed by the host turn, not by the item, and the
 * replay’s copy is stored once. A turn on this computer is never replayed, and has none. An agent only @all named is
 * keyed by which of the turn’s @alls it was, so one that joins before the replay shifts no other mention’s count (#2261).
 * @param {any} turn @param {{ named: string[], all: boolean }} who  one reply’s mentions
 * @returns {(handle: string) => string | undefined}
 */
export function replayKeys(turn, { named, all }) {
  const hostTurn = turn.remote?.current;
  if (!hostTurn) return () => undefined;
  turn.mentionCount ??= {};
  const nth = (/** @type {string} */ word) => {
    const n = turn.mentionCount[word] ?? 0;
    turn.mentionCount[word] = n + 1;
    return n;
  };
  const nthAll = all ? nth(EVERY_AGENT) : 0;
  return (handle) => (named.includes(handle) ? `${hostTurn}:${handle}:${nth(handle)}` : `${hostTurn}:${handle}:${EVERY_AGENT}:${nthAll}`);
}

/**
 * The end of a turn wakes the agents its replies settled there mentioned, now that its replies say how it ended. The
 * entries were stored when each reply was final; Delivery raises entry.waiting for each agent that can start a turn.
 * @param {any} rt @param {any} turn
 */
export function wakeMentioned(rt, turn) {
  for (const h of turn.mentioned ?? []) {
    const p = rt.personas.byHandle(h);
    const conv = rt.threads.conversationToWrite(turn.threadId);
    const target = p && rt.sessions.pendingIn(conv).find((x) => x.personaId === p.id && !x.retiredFork);
    if (target) rt.delivery.wake(target.id);
  }
}
