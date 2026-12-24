// A turn that ends with no reply (#485). A Claude Code turn of about 45 minutes ended with its report as the text after
// its last command, and Postbox posted the reply as an item with no text: the report reached no one, and the room
// worked on as if it hadn’t been sent. Whatever the backend did, such a turn is never posted as an empty message. It
// ends as a failed reply that says so, with Retry, keeping the turn’s last raw lines for diagnosis, and the agent hears
// of it at its next turn.

import { noteEnding, toldOfWork } from './ending-reaction.mjs';
import { clip } from './helpers.mjs';
import { didNoWork, endedExchange } from './reply-back.mjs';
import { isOwnWork, NO_ANSWER, READ_TOOLS } from './tool-gate.mjs';

/**
 * The turns that owe a reply: a message from the person or from another agent. Others may end quietly: an event (a
 * block answered or dismissed, a review, an app’s send), a scheduled wake, a lint pass or an app check.
 */
const ASKED = new Set(['user', 'agent']);

/**
 * Marks a turn that answered through one of Postbox’s tools that act, such as a reaction or a term, which leave no
 * item of the turn’s own. server/mcp.mjs and a host’s calls (remote/turns-tools.mjs) both call it, and so does a call
 * in Postbox’s own process (notedTools). `acted` marks one that did work (tool-gate.mjs, isOwnWork): a turn that showed
 * or changed something has it to report, so its reply goes back (reply-back.mjs, endedExchange). `wrote` names each
 * call that wasn’t only a read, for a retry to check (turn-transient.mjs).
 * @param {any} turn  the turn the call came from, or null @param {string} name @param {any} r  the tool’s result
 */
export function noteAnswer(turn, name, r) {
  noteEnding(turn, name, r);
  if (!turn || (r?.ok === false && !r?.waiting)) return;
  // Each of its calls that may have written, by name, which a retry of the turn is told to check (#1713): open_topic
  // and react are quiet and make no step, and a call outside Postbox’s process makes none either.
  if (!READ_TOOLS.has(name) && !(turn.wrote ??= []).includes(name)) turn.wrote.push(name);
  if (NO_ANSWER.has(name)) return;
  turn.answered = true;
  if (!isOwnWork(name)) return;
  turn.acted = true;
  toldOfWork(turn);
}

/**
 * A turn’s Postbox tools, each noting its answer as it returns, for a call made in Postbox’s own process, as the mock
 * backend makes them: MCP and a host note theirs once Postbox has read the call’s files, and noting twice changes
 * nothing. A tool that calls another (show_app, update_app) is noted once, as the call the agent made.
 * @param {any} turn @param {Record<string, Function>} tools
 */
export function notedTools(turn, tools) {
  if (!turn) return tools;
  const raw = { ...tools };
  for (const [name, fn] of Object.entries(raw))
    tools[name] = (/** @type {any[]} */ ...args) => {
      const r = fn.apply(raw, args);
      // A promise is noted when it settles; one that rejects answered nothing, and its caller hears why.
      if (typeof r?.then === 'function') void r.then((/** @type {any} */ done) => noteAnswer(turn, name, done)).catch(() => {});
      else noteAnswer(turn, name, r);
      return r;
    };
  return tools;
}

/**
 * Whether only other agents’ @-mentions woke the turn, with no retry, no continued host turn and no person’s message.
 * It asked nothing the person is waiting on, so one that does no work and writes nothing ends quietly (#2531): a status
 * line that names a busy agent still wakes it, and the turn it wakes has nothing to say. @param {any} turn
 */
function askedByAgentOnly(turn) {
  if (turn.asked?.message?.retry || turn.origin) return false;
  const asked = (turn.asked?.message?.entries ?? []).filter((/** @type {any} */ e) => e.source !== 'notice');
  return asked.length > 0 && asked.every((/** @type {any} */ e) => e.source === 'mention' && e.from && e.from !== 'you');
}

/**
 * Whether the person asked for a turn: their message, a slash command or Retry, or a host turn they continued. Only
 * such a turn shows its thoughts in its reply from the first, as they’re written (designs/intent.md). Any other may
 * end with nothing to say, so its thoughts start no reply until it writes or takes a step, and one that only thinks
 * leaves no row (#2531): a turn only other agents’ @-mentions or replies going back woke, an event’s (a block answered,
 * a review, a scheduled wake) and one its harness started itself (a job’s or a Monitor’s end). Its working row shows
 * the thinking meanwhile (reply-segment.mjs, startsReply). @param {any} turn
 */
export const personAsked = (turn) => ASKED.has(turn.kind) && !askedByAgentOnly(turn);

/** Whether a turn asked by a message wrote nothing, answered nothing and its exchange didn’t end. @param {any} turn */
const silent = (turn) => ASKED.has(turn.kind) && !turn.slash && !turn.said.trim() && !turn.answered && !endedExchange(turn);

/**
 * Whether a turn only other agents’ @-mentions woke ended quietly: it did no work and wrote nothing (#2531). Its
 * senders hear so (tellSenders). @param {any} turn
 */
export const endedQuietly = (turn) => silent(turn) && askedByAgentOnly(turn) && didNoWork(turn);

/**
 * Whether a turn that owes a reply ended with none: no text, no call that acted (noteAnswer), and nothing else of its
 * own in the thread (a block, an app, a card, a message it sent another agent, which carries fromTurnId).
 * @param {any} turn @param {readonly any[]} items  the thread’s
 */
export function endedWithoutReply(turn, items) {
  if (!silent(turn) || endedQuietly(turn)) return false;
  return !items.some((it) => (it.turnId === turn.id || it.fromTurnId === turn.id) && (it.kind !== 'agent' || it.text?.trim()));
}

/**
 * The failure an empty turn ends with: what the person reads, and the turn’s raw ending, which the failed reply keeps.
 * The agent is told too, at its next turn.
 * @param {any} rt @param {any} se @param {any} turn
 */
export function emptyReply(rt, se, turn) {
  rt.sessions.tell(
    se.id,
    'Your last turn in this conversation ended without a reply: nothing you wrote reached it, so no one read your answer. If you meant to report something, say it again now.',
  );
  return Object.assign(new Error(`@${se.handle}’s turn ended without a reply.`), {
    rawEnding: { backend: rt.personas.forSession(se)?.backend ?? null, lines: [...(turn.rawTail ?? [])] },
  });
}

/**
 * A turn that ended quietly (endedQuietly) tells each agent whose @-mention woke it, as a notice at that agent’s next
 * turn (the owner’s ruling on #2531: “Quiet, but tell the sender”), so a task handed by @-mention and dropped still
 * reaches an agent that can act on it. The notice wakes no one: sessions.tell adds to the sender’s context, which its
 * next turn reads, whatever starts that turn. A reply that came back on its own (`bounce`) isn’t a mention its sender
 * made, so its sender isn’t told: that exchange ended (#1591). Nor is an @all’s: it is a broadcast, whose line asks
 * each agent to end quietly when it only tells (room-mentions.mjs, toEveryAgent), and a room’s quiet answers to it
 * would fill the sender’s notices and push out the rest. @param {any} rt @param {any} se @param {any} turn
 */
export function tellSenders(rt, se, turn) {
  const conv = rt.threads.conversationToWrite(turn.threadId);
  const told = new Set();
  for (const e of turn.asked?.message?.entries ?? []) {
    if (e.source !== 'mention' || e.bounce || !e.from || told.has(e.from)) continue;
    told.add(e.from);
    const item = e.itemId ? rt.store.pending.item(e.threadId, e.itemId) : null;
    if (item?.toAll) continue;
    const sender = rt.sessions.pendingIn(conv).find((/** @type {any} */ x) => x.handle === e.from);
    if (!sender || sender.retiredFork || sender.id === se.id) continue;
    const said = clip(item?.text ?? e.text ?? '', 120);
    const parent = parentOf(rt, sender);
    if (!parent)
      rt.sessions.tell(sender.id, `@${se.handle} ended its turn without a reply to your mention (“${said}”). If you asked it for something, mention it again.`);
    else if (parent.id !== se.id)
      rt.sessions.tell(
        parent.id,
        `@${se.handle} ended its turn without a reply to @${sender.handle}’s mention (“${said}”). If it asked for something, mention @${se.handle} again.`,
      );
  }
}

/**
 * The agent that started a temporary agent, which hears in its place: a child closes as done once its own turn ends
 * with no task left (child-close.mjs, settleChild), so a notice in its context would never be read, and it isn’t
 * kept waiting for one. Its parent reads it at its next turn, which the child’s result brings. Null for any other
 * agent, or a child whose parent is gone. @param {any} rt @param {any} sender
 */
function parentOf(rt, sender) {
  const by = rt.store.pending.persona(sender.personaId)?.child?.by;
  return by ? (rt.store.pending.session(by) ?? null) : null;
}
