// How a turn in a Claude Code process that outlives it ends: at its result, with the process running on, or at the
// process’s exit before the CLI took its message (claude-live.mjs).

import { exitFailure, sessionTooLarge } from './claude-result.mjs';

/**
 * A turn’s end at its result, with its process still running: what it saves for the next turn and its checkpoint, as
 * runEnd does at an exit, and its error if the result is one. A session too large to go on is forgotten, not started
 * over (designs/architecture/background-processes.md, “A session that grows too large at a result”).
 * @param {any} ctx @param {any} mapper @param {{ written: boolean, forgotten: boolean }} o @returns {Error | null}
 */
export function endAtResult(ctx, mapper, { written, forgotten }) {
  const tooLarge = sessionTooLarge(mapper.result, '');
  if (tooLarge || forgotten) {
    ctx.saveState({ ...mapper.endState, claudeSessionId: null, fork: null, forkFrom: null, sizeLimitStart: true });
    if (written && tooLarge)
      return Object.assign(new Error('Claude Code’s session grew too large to take the message.'), { name: 'AbortError', notTaken: true });
    return exitFailure(mapper, 0, '');
  }
  ctx.saveState({ ...mapper.endState, ...(mapper.sessionId ? { fork: null } : {}) });
  const current = mapper.sessionId ?? ctx.state.claudeSessionId;
  if (mapper.lastUuid && current) ctx.checkpoint?.({ claudeSessionId: current, uuid: mapper.lastUuid });
  return exitFailure(mapper, 0, '');
}

/** A written message the process ended before taking. */
export const notTaken = () => Object.assign(new Error('The agent’s process ended before it took the message.'), { name: 'AbortError', notTaken: true });
