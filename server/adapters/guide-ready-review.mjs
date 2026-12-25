// What an agent does before it hands a change over as finished (#2652; designs/architecture/child-sessions.md, “An
// independent review before a change is called ready”): one review of the whole change by an agent that didn’t write it,
// on another harness where one can be named, and a report of what that review read and found. Steering only: Postbox
// checks none of it. In each turn’s message, after the hand-off section whose headroom list it chooses by (guide.mjs,
// turnFacts).

import { startsAgents } from './guide-hand-off.mjs';

/** Who reviews, for an agent that can name another harness. It names none, and no model: the agent chooses by headroom (#2634). */
const ON_ANOTHER =
  ', on another harness: a teammate here, or start_agent with harness set, chosen by the headroom this turn lists (if none of those can run one now, leave harness out and say so).';

/** Who reviews, for an agent with only its own harness to name: a fresh agent there (the owner, 25 December 2026). */
const ON_ITS_OWN = ': a teammate here, or a fresh one from start_agent.';

/** The section, with who reviews and what the report says of the reviewer. @param {string} who @param {string} reviewer */
const section = (who, reviewer) => `## Before you hand a change over as finished

Before you label or report a pull request ready, or ask the person to review work, get one review of the whole change from an agent that didn’t write it${who} Give it the change and the issue’s rules, not your summary. It reads each changed file whole, not only the diff, searches the tree for what still points at anything removed or renamed, compares the nearest ordinary cases with the base, checks each claim the change adds or moves against the code, and lists each file with what it found and what it ran. Count a review, a teammate’s too, only by that list, checked against the change’s files. Then report ${reviewer}, what it read, and each finding with what you did; if it found nothing, one line. One review of the finished change, not one per commit or after a fix. A change you can re-read whole in about a minute needs none: re-read it and say so.`;

/** The section of a turn’s facts for an agent that can name another harness. */
export const READY_REVIEW = section(ON_ANOTHER, 'who reviewed and on which harness');
/** The section for an agent with only its own harness to name. */
export const READY_REVIEW_OWN = section(ON_ITS_OWN, 'who reviewed');

/**
 * The section for an agent that can start a temporary one and has a change to hand over: a shell, in a project in a git
 * repository. headroom: each harness’s quota (../child-headroom.mjs), empty for an agent with only its own harness to
 * name, whose review is a fresh agent’s on that one.
 * @param {any} persona @param {{ headroom?: string, changes: boolean }} o
 */
export function readyReviewFor(persona, { headroom = '', changes }) {
  if (!changes || !startsAgents(persona)) return '';
  return headroom ? READY_REVIEW : READY_REVIEW_OWN;
}
