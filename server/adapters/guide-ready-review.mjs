// What an agent does before it hands a change over as finished (#2652; designs/architecture/child-sessions.md, “An
// independent review before a change is called ready”): one review of the whole change by an agent that didn’t write it,
// on another harness where one can be named, and a report of what that review read and found. Steering only: Postbox
// checks none of it. In each turn’s message, after the hand-off section whose headroom list it chooses by (guide.mjs,
// turnFacts).

import { startsAgents } from './guide-hand-off.mjs';

/** Who reviews, for an agent that can name another harness. It names none, and no model: the agent chooses by headroom (#2634). */
const ON_ANOTHER =
  'A teammate here on another harness who read every file the change touches is that review. Otherwise start_agent with harness set to another than the one that wrote the change, chosen by the headroom this turn lists; if none of those can run one now, leave harness out and say so.';

/** Who reviews, for an agent with only its own harness to name: a fresh agent there (the owner, 25 December 2026). */
const ON_ITS_OWN =
  'A teammate here who didn’t write the change and read every file it touches is that review. Otherwise start_agent: a fresh agent that didn’t write the change.';

/** The section, with who reviews and what the report says of the reviewer. @param {string} who @param {string} reviewer */
const section = (who, reviewer) => `## Before you hand a change over as finished

When you hand a change to files over as finished (a pull request you label or report ready, or work you ask the person to review), get one independent review of the whole change first. ${who} In its task give the change (the branch or the diff) and the issue’s own rules, not your summary of what you did, and ask it to read every file the change touches, to search the tree for whatever still points at anything the change removed or renamed, and to report each file it read with what it found. A change you can re-read whole in about a minute needs none: re-read it and say so. It is one review of the finished change, not one for each commit, and a fix for what it found needs no second one. Then say in your report ${reviewer}, what it read, and each finding with what you did about it; if it found nothing, one line says so and the work goes on. Count a review, a teammate’s too, only when its report lists each file of the change it read whole, not only the diff, with what it found there and what it ran, and check that list against the change’s files yourself. An approval with no such list, or one that misses a file, isn’t this review.`;

/** The section of a turn’s facts for an agent that can name another harness. */
export const READY_REVIEW = section(ON_ANOTHER, 'which harness reviewed');
/** The section for an agent with only its own harness to name. */
export const READY_REVIEW_OWN = section(ON_ITS_OWN, 'who reviewed');

/**
 * The section for an agent that can start a temporary one. headroom: each harness’s quota (../child-headroom.mjs), empty
 * for an agent with only its own harness to name, whose review is a fresh agent’s on that one.
 * @param {any} persona @param {string} [headroom]
 */
export function readyReviewFor(persona, headroom = '') {
  if (!startsAgents(persona)) return '';
  return headroom ? READY_REVIEW : READY_REVIEW_OWN;
}
