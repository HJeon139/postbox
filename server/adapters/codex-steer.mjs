// A word into a running Codex turn (#2413, server/busy-nudge.mjs; #2654, server/parent-word.mjs).

/**
 * Says something to the turn that runs (#2413, server/busy-nudge.mjs), and answers whether it took it: one that has ended
 * meanwhile refuses it. @returns {Promise<boolean>}
 * @param {(method: string, params: any) => Promise<any>} request @param {any} ctx @param {string | null} turnId @param {string} text
 */
export const steer = (request, ctx, turnId, text) =>
  request('turn/steer', { threadId: ctx.state.codexThreadId, expectedTurnId: turnId, input: [{ type: 'text', text }] }).then(
    () => true,
    () => false,
  );
