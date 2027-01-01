// A turn that ends on a reaction (#2381; designs/rooms-at-scale.md, “A turn that ends on a reaction”): what the agent
// writes after react’s `end` isn’t posted. No wake is counted or held: an @-mention in anything posted still always
// wakes (#1591).

import { postboxTool } from './tool-gate.mjs';

/**
 * Whether a turn did work it hasn’t told of: since its last step of its own it wrote no words, and did nothing through a
 * tool of Postbox’s that acts. A line before the work (“Let me run the tests.”) tells nothing of it. Its ending reaction
 * doesn’t end it yet, since what it writes next is its report. @param {any} turn
 */
export const owesReport = (turn) => turn?.untold === true;

/**
 * Whether a turn owes the person its answer to `it`: their message to this agent or to every agent, which the turn
 * took (#2752, #2781). It does until it writes words after its last look (tool-gate.mjs, LOOKS), or shows anything but
 * a progress block through a tool of Postbox’s that acts (#2814). If it took another of the person’s messages,
 * what it did may answer that one, so it does until held open once for this one (answerHeld).
 * @param {any} turn @param {any} it  the item reacted to @param {readonly any[]} took  the entries the turn took
 */
export function owesAnswer(turn, it, took) {
  if (!turn) return false;
  const asked = took.filter((e) => e.source === 'person');
  if (!asked.some((e) => e.itemId === it.id)) return false;
  if (!turn.toldSinceLook && !turn.shownAnswer) return true;
  return asked.some((e) => e.itemId !== it.id) && !turn.answersHeld?.includes(it.id);
}

/**
 * The turn was held open for its answer to `id`, the person’s message: the words it writes next answer that one. A
 * subagent’s reaction (noteSubagentEnd counted it, and noteEnding hasn’t counted it off) holds nothing for its parent,
 * whose words come after its own. @param {any} turn @param {string} id
 */
export function answerHeld(turn, id) {
  if (!turn.subagentEnds) (turn.answersHeld ??= []).push(id);
}

/** The turn wrote words: they tell of its work, and may answer the person (owesAnswer). @param {any} turn */
export function wroteWords(turn) {
  toldOfWork(turn);
  turn.toldSinceLook = true;
  turn.saidSinceStep = true;
}

/**
 * The turn showed or changed something through one of Postbox’s tools that act (tool-gate.mjs, isOwnWork): it told of
 * its work. Anything shown but a progress block answers for the rest of the turn. A progress block says work is under
 * way, before or after a look, so it never answers: the answer is text written with it (#2814).
 * @param {any} turn @param {boolean} progress
 */
export function actedThroughPostbox(turn, progress) {
  toldOfWork(turn);
  if (!progress) turn.shownAnswer = true;
}

/**
 * The turn looked through one of Postbox’s tools (tool-gate.mjs, LOOKS): the words before it were written before it
 * knew. @param {any} turn
 */
export function readThroughPostbox(turn) {
  turn.toldSinceLook = false;
  turn.saidSinceStep = false;
}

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
  // A subagent’s reaction isn’t its parent’s end: the parent still has its report to write. One the tool held open
  // (`held`, reactions.mjs) is counted off too, or the parent’s own ending reaction later would be taken for it.
  if ((ends || (name === 'react' && r?.held === true)) && turn.subagentEnds) turn.subagentEnds--;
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
  if (postbox) return;
  turn.untold = true;
  // Words before a step of its own are from the middle of the work, not its report (review-note.mjs).
  turn.saidSinceStep = false;
}

/**
 * A tool call the harness reported: a subagent’s ending reaction is told apart here, since a call to Postbox’s server
 * doesn’t say who in the turn made it. @param {any} turn @param {{ name?: any, who?: any, input?: any }} call
 */
export function noteSubagentEnd(turn, { name, who, input }) {
  if (!who || input?.end !== true || postboxTool(name) !== 'react') return;
  turn.subagentEnds = (turn.subagentEnds ?? 0) + 1;
}
