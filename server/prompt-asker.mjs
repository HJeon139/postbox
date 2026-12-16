// Whose call a permission prompt can be for (#1614; designs/508/1975-live-process.md, “Who may call a tool”): the running
// turn’s, or, between turns, a background subagent’s in a process that outlived its turn. The turns of one process share
// the record of the calls its stream showed (turn-work.mjs), so a prompt still counts only for a call that stream showed,
// waiting for its result, with its name and input, and once (prompt-claim.mjs), whichever side of a turn’s end it came.

import { shareCalls } from './turn-work.mjs';

/** A turn starts in a live process: it shares its calls, and stands for it once it has ended. @param {any} turn @param {any} execution */
export function joinProcess(turn, execution) {
  shareCalls(turn, execution.asker);
  execution.asker = turn;
}

/**
 * The running turn, or the last turn of the live process that runs on with none, or undefined: nobody asks.
 * @param {any} rt @param {string} sessionId
 */
export function askerOf(rt, sessionId) {
  const turn = rt.turns.get(sessionId);
  if (turn) return turn;
  const execution = rt.running.executionOf(sessionId);
  return execution?.outlived && !execution.retiring ? execution.asker : undefined;
}

/** Whether a prompt taken for `asker` still has someone to ask for it: the same turn, or another of the same process. @param {any} rt @param {any} asker */
export function stillAsks(rt, asker) {
  const now = askerOf(rt, asker.sessionId);
  return now === asker || (Boolean(now?.seenCalls) && now.seenCalls === asker.seenCalls);
}

/**
 * Whether a card outlives the turn that just ended: a subagent’s, whose call waits on in its process, which runs on. The
 * process’s end expires it (processGone). @param {{ process?: import('./running.mjs').Execution }} wait  as askPerson keeps it
 */
export const outlivesTurn = ({ process }) => Boolean(process?.outlived && !process.retiring);
