// A word into a running Codex turn (#2413, server/busy-nudge.mjs).

/**
 * Says something to the turn that runs (#2413, server/busy-nudge.mjs). One that has ended meanwhile refuses it, which is fine.
 * @param {(method: string, params: any) => Promise<any>} request @param {any} ctx @param {string | null} turnId @param {string} text
 */
export const steer = (request, ctx, turnId, text) =>
  void request('turn/steer', { threadId: ctx.state.codexThreadId, expectedTurnId: turnId, input: [{ type: 'text', text }] }).catch(() => {});
