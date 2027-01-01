// An agent that asked another agent for something while answering the person owes the person a report once the answer
// comes back (#2862; designs/rooms-at-scale.md, “A turn that ends on a reaction”). Postbox can’t tell whether the report
// is still owed, so it asks the agent once. Marks kept on inbox entries say which answer to ask about, so the check
// costs no more in a long room.

import { subagentsReaction } from './ending-reaction.mjs';

/**
 * Whether an entry asks for the person: their message, an answer to such an ask (a second round of the same check), or
 * the private note that asks for a check of a final commit (#2868), which the person is owed a report on. Postbox’s
 * other checks, such as a formatting warning, ask for no one. @param {any} e
 */
const forThePerson = (e) => e.source === 'person' || e.answersAsk || (e.source === 'check' && e.retryId?.startsWith('review-note:'));

/**
 * The marks for the entry a wake makes, set as it’s sent: `forPerson` when the waking turn took an entry for the person
 * (forThePerson), so what it asks is for them; `answersAsk` when that turn took a `forPerson` ask from the agent it now
 * wakes, so this answers it. A turn that took an answer and asks nobody ends the chain. What a turn took keeps its
 * `takenBy` once delivered, so a reply that goes back as its turn ends still finds it.
 * @param {any} rt @param {string} fromSessionId @param {string | undefined} fromTurnId @param {string} handle  without @
 */
export function askMarks(rt, fromSessionId, fromTurnId, handle) {
  if (!fromTurnId) return {};
  const took = rt.delivery.inbox(fromSessionId).filter((/** @type {any} */ e) => e.takenBy === fromTurnId);
  const to = handle.toLowerCase();
  return {
    ...(took.some(forThePerson) ? { forPerson: true } : {}),
    ...(took.some((/** @type {any} */ e) => e.forPerson && e.from?.toLowerCase() === to) ? { answersAsk: true } : {}),
  };
}

/**
 * The answer an ending reaction to `it` is held once for, if any: one that answers what this agent asked for the
 * person, not asked about before, in a turn that has posted no words, and that isn’t a subagent’s reaction
 * (subagentsReaction). Each answer counts by itself, so two agents’ answers are each held once, but not after
 * another rule held this turn’s reaction (`reactionHeld`, set by the react tool): no turn is held by two rules in a row.
 * @param {any} turn @param {any} it  the item reacted to @param {readonly any[]} took  the entries the turn took
 * @param {import('./mcp-call-by.mjs').CallBy} [by]
 */
export function askedAnswer(turn, it, took, by = null) {
  if (!turn || (turn.reactionHeld && turn.reactionHeld !== 'asked') || subagentsReaction(turn, by) || turn.said?.trim()) return undefined;
  return took.find((e) => e.answersAsk && !e.reportAsked && e.itemId === it.id);
}
