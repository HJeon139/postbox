// A turn that ends on a reaction (#2381). An agent with nothing to add may react and write nothing (#1712), but a model
// closes its turn with a line, and some harnesses make it write one. In a room of 15 December 2026 agents reacted and
// then wrote “✅” or “I reacted to @gem’s ✅ and am not replying.”, and each line woke the next agent. So the agent says
// that its reaction is the turn’s end (react’s `end`), and what it writes after that isn’t posted: it wakes no one,
// whatever it names. Nothing is counted or held: an @-mention in anything posted still always wakes (#1591).
//
// A turn that began on a result (a child’s, a handed task’s) owes its report as much as one that worked: the agent was
// woken to say what came of it (#2517), so its reaction doesn’t end it until it has written words.
//
// The turn goes on if the agent does: a step of its own, or another of Postbox’s tools, and its words post again. Every
// doubt is settled that way, since a line too many costs a turn, and an answer not posted is lost.

import { postboxTool } from './tool-gate.mjs';

/**
 * Whether a turn did work it hasn’t told of: since its last step of its own it wrote no words, and did nothing through a
 * tool of Postbox’s that acts. A line before the work (“Let me run the tests.”) tells nothing of it. Its ending reaction
 * doesn’t end it yet, since what it writes next is its report. @param {any} turn
 */
export const owesReport = (turn) => turn?.untold === true;

/** The turn told of its work: in words, or through a tool of Postbox’s that acts (tool-gate.mjs, isOwnWork). @param {any} turn */
export function toldOfWork(turn) {
  turn.untold = false;
}

/**
 * One of Postbox’s tools answered: a reaction the agent ends its turn on ends it, and any other call goes on with it.
 * @param {any} turn  the turn the call came from, or null @param {string} name @param {any} r  the tool’s result
 */
export function noteEnding(turn, name, r) {
  if (!turn) return;
  const ends = name === 'react' && r?.ends === true;
  // A subagent’s reaction isn’t its parent’s end: the parent still has its report to write.
  if (ends && turn.subagentEnds) turn.subagentEnds--;
  else turn.endedOnReaction = ends;
}

/**
 * A step the turn reported: one of the agent’s own, started or finished, means it works on. A subagent’s doesn’t, nor
 * does a thought or narration. It’s work to tell of, unless it’s a call to one of Postbox’s own tools, whose answer says
 * whether it acted. @param {any} turn @param {{ who?: any, kind?: any, postbox?: boolean }} step
 */
export function stepGoesOn(turn, { who, kind, postbox }) {
  if (who || kind === 'thought' || kind === 'said') return;
  turn.endedOnReaction = false;
  if (!postbox) turn.untold = true;
}

/**
 * A tool call the harness reported: a subagent’s ending reaction is told apart here, since a call to Postbox’s server
 * doesn’t say who in the turn made it. @param {any} turn @param {{ name?: any, who?: any, input?: any }} call
 */
export function noteSubagentEnd(turn, { name, who, input }) {
  if (!who || input?.end !== true || postboxTool(name) !== 'react') return;
  turn.subagentEnds = (turn.subagentEnds ?? 0) + 1;
}
