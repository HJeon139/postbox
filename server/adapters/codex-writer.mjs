// A Codex thread another app-server on the host still writes (#2081): Codex refuses its resume with “already has an
// active writer”. The turn asks the runtime to take the thread back (ctx.remote.takeBack, server/remote/turns-take-back.mjs)
// and resumes once more, or fails saying which turn holds it.

/**
 * Whether Codex refused thread `threadId` because another process writes it: its words, as the issue recorded them.
 * Their JSON-RPC code wasn’t recorded, so the whole message is matched, for this thread only, as openThread matches a
 * missing rollout (#587). @param {any} error @param {string} threadId
 */
const heldThread = (error, threadId) => error?.message === `thread ${threadId} already has an active writer`;

/**
 * Resumes a thread, taking it back once when Codex says another process still writes it. Without takeBack (a turn on
 * this computer, where Stop waits for the app-server’s whole group to exit), Codex’s refusal stands.
 * @param {any} ctx @param {string} threadId @param {() => Promise<any>} resume @param {number} waitMs  how long a stop of the holder is waited for
 */
export async function resumeTakingBack(ctx, threadId, resume, waitMs) {
  try {
    return await resume();
  } catch (error) {
    const takeBack = ctx.remote?.takeBack;
    if (ctx.signal.aborted || typeof takeBack !== 'function' || !heldThread(error, threadId)) throw error;
    const held = await takeBack((state) => state?.codexThreadId === threadId, waitMs);
    if (ctx.signal.aborted) throw error;
    if (held.taken) return resume();
    const lead = `Codex couldn’t open @${ctx.persona?.handle}’s thread: another Codex process on the host still writes it (“already has an active writer”).`;
    throw Object.assign(new Error(`${lead} ${held.why}`), { cause: error });
  }
}
