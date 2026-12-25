// What an agent does before it hands a change over as finished (#2652; designs/architecture/child-sessions.md, “An
// independent review before a change is called ready”): one review of the whole change from another harness, and a report
// of what that review read and found. Steering only: Postbox checks none of it. In each turn’s message, after the
// hand-off section whose headroom list it chooses by (guide.mjs, turnFacts).

import { startsAgents } from './guide-hand-off.mjs';

/** The section of a turn’s facts. It names no harness and no model: the agent chooses, by headroom where its turn lists it (#2634). */
export const READY_REVIEW = `## Before you hand a change over as finished

When you hand a change to files over as finished (a pull request you label or report ready, or work you ask the person to review), get one independent review of the whole change first. A teammate here on another harness who read every file the change touches is that review. Otherwise start_agent with harness set to another than the one that wrote the change, chosen by the headroom this turn lists. In its task give the change (the branch or the diff) and the issue’s own rules, not your summary of what you did, and ask it to read every file the change touches, to search the tree for whatever still points at anything the change removed or renamed, and to report each file it read with what it found. A change you can re-read whole in about a minute needs none: re-read it and say so. It is one review of the finished change, not one for each commit, and a fix for what it found needs no second one. Then say in your report which harness reviewed, what it read, and each finding with what you did about it; if it found nothing, one line says so and the work goes on. An approval that read part of the change isn’t this review. If no other harness can run one now, say that instead of calling the change independently reviewed.`;

/**
 * The section for an agent that can start a temporary one on another harness than its own. headroom: each harness’s
 * quota (../child-headroom.mjs), empty for an agent with only its own harness to name, which is told nothing.
 * @param {any} persona @param {string} [headroom]
 */
export const readyReviewFor = (persona, headroom = '') => (startsAgents(persona) && headroom ? READY_REVIEW : '');
