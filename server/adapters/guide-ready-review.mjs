// What an agent does before it calls a change ready (#2652; designs/architecture/child-sessions.md, “An independent
// review before a change is called ready”): one review of the whole change by a temporary agent on another harness, and a
// report of what that review read and found. Steering only: Postbox checks none of it. In each turn’s message, beside the hand-off
// section it builds on (guide.mjs, turnFacts), since Antigravity’s rules file has no room for it.

import { HARNESSES } from '../child-harness.mjs';

/** The section of a turn’s facts. It names no harness and no model: the agent chooses by headroom (#2634). */
export const READY_REVIEW = `## Before you call a change ready

Before you say a change to files is ready (a label that says so, “done”, or asking the person to review it), get one independent review of the whole change: start_agent with harness set to one other than the harness that wrote the change, chosen by headroom where this turn lists it. In its task give the change itself (the branch or the diff) and the issue’s own rules, not your summary of what you did, and ask it to read every file the change touches, to search the tree for whatever still points at anything the change removed or renamed, and to report each file it read with what it found. That is one review of the finished change, not one for each commit, and a fix for what it found needs no second one. Then say in your report which harness reviewed, what it read, and each finding with what you did about it; if it found nothing, one line says so and the work goes on. A teammate’s approval that read part of the change isn’t this review. If no other harness can start one, say so instead of calling the change independently reviewed.`;

/**
 * The section for an agent whose harness can start a temporary one, and that isn’t one: a temporary agent told this
 * would start a reviewer for its review. @param {any} persona
 */
export const readyReviewFor = (persona) => (!persona.child && HARNESSES.includes(persona.backend) ? READY_REVIEW : '');
