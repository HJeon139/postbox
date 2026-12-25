// A word into a running Codex turn (#2413, server/busy-nudge.mjs; #2654, server/parent-word.mjs).

/** How long a turn has to answer before what was said to it counts as not taken. */
const ANSWER_MS = 10_000;

/**
 * Says something to the turn that runs (#2413, server/busy-nudge.mjs), and answers whether it took it: one that has ended
 * meanwhile refuses it, and one that gives no answer in time didn’t. @returns {Promise<boolean>}
 * @param {(method: string, params: any) => Promise<any>} request @param {any} ctx @param {string | null} turnId @param {string} text
 * @param {number} [answerMs]
 */
export const steer = (request, ctx, turnId, text, answerMs = ANSWER_MS) =>
  new Promise((resolve) => {
    const late = setTimeout(() => resolve(false), answerMs);
    late.unref?.();
    const answered = (/** @type {boolean} */ took) => {
      clearTimeout(late);
      resolve(took);
    };
    request('turn/steer', { threadId: ctx.state.codexThreadId, expectedTurnId: turnId, input: [{ type: 'text', text }] }).then(
      () => answered(true),
      () => answered(false),
    );
  });
