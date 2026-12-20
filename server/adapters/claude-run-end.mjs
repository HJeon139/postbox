// How a Claude Code run ends, once its process has closed: what it saves for the session’s next turn, its checkpoint,
// and whether the turn succeeded, failed, or must start over (a branch point, a session or a size Claude Code can’t go
// on from). Moved from claude-code.mjs’s run() at its size limit.

import { remoteSaid } from './claude-code-remote.mjs';
import { exitFailure, sessionTooLarge } from './claude-result.mjs';
import { forkPointMissing } from './claude-stream.mjs';

/**
 * The end of a run: `{ value }` to resolve it with, or `{ error }` to reject it with.
 * @param {{ ctx: any, mapper: any, code: number | null, signal?: string | null, stderr: string, fork: any, resume: boolean, attach: boolean, remote: any }} o
 * @returns {{ value?: any, error?: Error }}
 */
export function runEnd({ ctx, mapper, code, signal, stderr, fork, resume, attach, remote }) {
  // A fork whose branch point is gone keeps nothing from this run: no session id, no checkpoint.
  if (fork?.uuid && !ctx.signal.aborted && forkPointMissing(mapper.result, stderr)) return { value: { missingForkPoint: true } };
  ctx.saveState({ ...mapper.endState, ...(mapper.sessionId ? { fork: null } : {}) });
  const current = mapper.sessionId ?? ctx.state.claudeSessionId;
  // On a host, the result says what stderr does (remoteSaid). A session too large to go on (#674) keeps no
  // checkpoint, so no thread branches into it.
  const said = remote ? remoteSaid(stderr, mapper.result) : stderr;
  const tooLarge = sessionTooLarge(mapper.result, said);
  if (mapper.lastUuid && current && !tooLarge) ctx.checkpoint?.({ claudeSessionId: current, uuid: mapper.lastUuid });
  if (ctx.signal.aborted) return { value: {} };
  // A session to resume or fork that Claude Code no longer has.
  if ((resume || fork) && /No conversation found|session .* not found/i.test(said)) return { value: { missingSession: true } };
  // One too large to go on: a resumed or forked one starts over (deliver); any other, or a replay, isn’t kept.
  if (tooLarge && (resume || fork) && !attach) return { value: { tooLarge: true } };
  if (tooLarge) ctx.saveState({ claudeSessionId: null });
  const error = exitFailure(mapper, code, stderr, signal);
  return error ? { error } : { value: {} };
}
