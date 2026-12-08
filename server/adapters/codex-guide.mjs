// Gives a resumed or forked Codex thread the guide Postbox built for this turn (#2006). thread/resume and thread/fork
// accept developerInstructions but don’t send them to the model (checked with codex-cli 0.167.0 and 0.174.0, by
// tools/backend-conformance.mjs): the thread keeps the guide it started with. So when the guide differs from the one
// the thread has, it goes into the thread’s history as one developer message, through thread/inject_items.
//
// The agent’s state keeps one record, `codexGuide`: the thread, a hash of the guide it started with (`start`, null when
// Postbox didn’t see the start), and a hash of the guide it has now (`now`). A compaction can fold an injected message
// away but keeps the thread’s own developer instructions, so after one the thread is taken to have its start guide.
import { createHash } from 'node:crypto';

/** The words before the guide, so the model reads it as replacing every guide before it. */
export const GUIDE_CHANGED = '[Postbox] Your guide changed. It replaces the developer instructions this conversation started with, and any guide given since:';

/** @typedef {{ thread: string, start: string | null, now: string | null }} GuideRecord */

/** @param {string} guide */
const digest = (guide) => createHash('sha256').update(guide).digest('hex');

/** The inject_items errors already logged in this process, by their code, so an older Codex logs each once. */
const injectFailures = new Set();

/** Saves `record` as the agent’s `codexGuide`, only when it differs, so a turn with nothing new writes no state. */
function save(/** @type {any} */ ctx, /** @type {GuideRecord} */ record) {
  const old = ctx.state.codexGuide;
  if (old?.thread === record.thread && old?.start === record.start && old?.now === record.now) return;
  ctx.state.codexGuide = record;
  ctx.saveState({ codexGuide: record });
}

/**
 * Brings the thread `id` up to `guide`. A new thread got it as developerInstructions. A resume or a fork whose thread
 * already has this guide needs nothing; otherwise it’s injected, and recorded once Codex answers, since the injected
 * item is in the thread’s history from then on, whatever happens to the turn. A fork starts from the record of the
 * thread it came from (`sourceThreadId`), while that thread never had a guide injected. A /compact turn (`compact`) delivers nothing: it isn’t a prompt.
 * Codex answering inject_items with any JSON-RPC error, a missing method on an older Codex or another refusal, doesn’t
 * fail the turn: it runs on the guide the thread has, and the server log says so once per error code.
 * @param {any} ctx @param {(method: string, params?: any) => Promise<any>} request
 * @param {{ id: string, guide: string, opened: 'start' | 'resume' | 'fork', sourceThreadId?: string | null,
 *   compact?: boolean, log?: (line: string) => void }} turn
 */
export async function deliverCodexGuide(ctx, request, { id, guide, opened, sourceThreadId = null, compact = false, log = (l) => console.error(l) }) {
  const hash = digest(guide);
  if (opened === 'start') return save(ctx, { thread: id, start: hash, now: hash });
  if (compact) return;
  /** @type {GuideRecord | undefined} */
  const record = ctx.state.codexGuide;
  const from = opened === 'fork' ? sourceThreadId : id;
  const known = record?.thread === from ? record : null;
  // A fork is cut at a past turn, which may come before the source’s last injected guide, so it trusts the source’s
  // record only while that thread never had one injected.
  const trusted = known && (opened !== 'fork' || known.now === known.start);
  const base = { start: known?.start ?? null, now: trusted ? known.now : null };
  if (base.now === hash) return save(ctx, { thread: id, ...base });
  const item = { type: 'message', role: 'developer', content: [{ type: 'input_text', text: `${GUIDE_CHANGED}\n\n${guide}` }] };
  try {
    await request('thread/inject_items', { threadId: id, items: [item] });
  } catch (/** @type {any} */ e) {
    // Only Codex’s own answer, a JSON-RPC error with its numeric code: a turn that ended first fails with that error.
    if (typeof e?.code !== 'number') throw e;
    if (!injectFailures.has(e.code)) {
      injectFailures.add(e.code);
      const who = ctx.persona?.handle ? `${ctx.persona.handle}’s ` : 'a ';
      log(
        `Postbox couldn’t give ${who}${opened === 'fork' ? 'forked' : 'resumed'} Codex thread its current guide: thread/inject_items failed (“${e.message ?? e}”, ${e.code}), so it runs on the guide it has (#2006).`,
      );
    }
    return;
  }
  save(ctx, { thread: id, start: base.start, now: hash });
}

/**
 * The state patch after a compaction of the agent’s Codex thread: it keeps the guide it started with, and an injected
 * one may be gone, so the next turn injects only a guide that differs from the start’s. Empty with no record.
 * @param {any} state @returns {{ codexGuide?: GuideRecord }}
 */
export function guideAfterCompaction(state) {
  const record = state.codexGuide;
  return record?.thread ? { codexGuide: { ...record, now: record.start } } : {};
}
