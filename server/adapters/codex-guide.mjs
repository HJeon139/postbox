// Gives a resumed or forked Codex thread the guide Postbox built for this turn (#2006). thread/resume and thread/fork
// accept developerInstructions but don’t send them to the model (checked with codex-cli 0.167.0 and 0.174.0, by
// tools/backend-conformance.mjs): the thread keeps the guide it started with. So when the guide differs from the one
// this thread last got, it goes into the thread’s history as one developer message, through thread/inject_items.
import { createHash } from 'node:crypto';

/** The words before the guide, so the model reads it as replacing the one the thread started with. */
export const GUIDE_CHANGED = '[Postbox] Your guide changed. It replaces the developer instructions this conversation started with:';

/** @param {string} guide */
const digest = (guide) => createHash('sha256').update(guide).digest('hex');

/** The inject_items errors already logged in this process, by their text, so an older Codex logs it once. */
const injectFailures = new Set();

/**
 * Brings the thread `id` up to `guide`, and says what to save once turn/start is accepted (`remember`), so a start
 * that fails delivers it again. A new thread got it as developerInstructions; a resume whose last guide was this one
 * needs nothing; a fork, or a resume to a changed guide, gets it injected. A Codex without thread/inject_items
 * answers with an error: the turn goes on with the guide the thread has, as before, and the server log says so once.
 * @param {any} ctx @param {(method: string, params?: any) => Promise<any>} request
 * @param {{ id: string, guide: string, opened: 'start' | 'resume' | 'fork',
 *   log?: (line: string) => void }} turn
 * @returns {Promise<() => void>} remember
 */
export async function deliverCodexGuide(ctx, request, { id, guide, opened, log = (l) => console.error(l) }) {
  const sent = JSON.stringify([id, digest(guide)]);
  const remember = () => ctx.saveState({ codexGuide: sent });
  if (opened === 'start' || (opened === 'resume' && ctx.state.codexGuide === sent)) return remember;
  const item = { type: 'message', role: 'developer', content: [{ type: 'input_text', text: `${GUIDE_CHANGED}\n\n${guide}` }] };
  try {
    await request('thread/inject_items', { threadId: id, items: [item] });
    return remember;
  } catch (/** @type {any} */ e) {
    // Only Codex’s own answer, a JSON-RPC error with its numeric code: a turn that ended first fails with that error.
    if (typeof e?.code !== 'number') throw e;
    const why = `${e.message ?? e} (${e.code})`;
    if (!injectFailures.has(why)) {
      injectFailures.add(why);
      log(
        `Postbox couldn’t give a resumed Codex thread its current guide: thread/inject_items failed (“${why}”), so it runs on the guide it started with (#2006).`,
      );
    }
    return () => {};
  }
}
