// The standing-ask reader’s model (designs/architecture/walk-away-uat.md, “What stays in front of agents”, “The call”):
// a harness the conversation’s agents use, Claude Code first, asked for its newest low-cost model of its own vendor,
// read from what it lists now. So the person’s words go only to a vendor the room already sends them to.

import { FAMILIES, familyModel } from './child-small.mjs';
import { claudeHere, claudeOnce } from './claude-once.mjs';
import { VENDOR, vendorOf } from './model-vendor.mjs';

/** How long a call may take before it’s given up, as an outage: the next of the person’s words reads again. */
const READ_MS = 60_000;

/**
 * The persona whose harness reads: one of the conversation’s agents on Claude Code, here or on a host, else the first
 * whose harness answers one call alone (tryModel, as a pick checks). Null when none does.
 * @param {any} rt @param {string} threadId @returns {any}
 */
export function readerPersona(rt, threadId) {
  const conv = rt.threads.lineage(threadId).at(-1);
  const personas = rt.sessions
    .in(conv)
    .map((/** @type {any} */ se) => rt.personas.get(se.personaId))
    .filter((/** @type {any} */ p) => p?.backend && VENDOR[p.backend]);
  const alone = (/** @type {any} */ p) =>
    p.backend === 'claude-code' && !p.remote
      ? Boolean(claudeHere(rt.adapters))
      : Boolean(rt.adapters.models?.tries) && typeof rt.adapters.get?.(p.backend)?.tryModel === 'function';
  const usable = personas.filter(alone);
  return usable.find((/** @type {any} */ p) => p.backend === 'claude-code') ?? usable[0] ?? null;
}

/**
 * The reader: a test’s (rt.standing), else one call of the chosen harness’s low-cost model, through claudeOnce for
 * Claude Code on this computer, with no tools, settings or session, else through its ask at low effort. Null when
 * no harness here can read, or it lists no low-cost model of its own vendor.
 * @param {any} rt @param {string} threadId @returns {Promise<import('./standing-reader.mjs').Reader | null>}
 */
export async function readerOf(rt, threadId) {
  if (rt.standing !== undefined) return rt.standing;
  const persona = readerPersona(rt, threadId);
  if (!persona) return null;
  const { backend } = persona;
  const own = (/** @type {string} */ id) => vendorOf(id) === VENDOR[backend];
  const model = await familyModel(rt, backend, persona, [FAMILIES], 'low', own).catch(() => null);
  if (!model) return null;
  const bin = backend === 'claude-code' && !persona.remote ? claudeHere(rt.adapters) : null;
  const spawnImpl = rt.adapters.get(backend)?.spawn; // the adapter’s own, as its turns use
  if (bin) return (prompt) => claudeOnce(bin, prompt, { model, timeoutMs: READ_MS, spawnImpl });
  return async (prompt) => {
    const stop = AbortSignal.timeout(READ_MS);
    const { text } = await rt.adapters.models.tries.ask(backend, persona.remote?.hostId ?? null, model, { prompt, effort: 'low' }, stop);
    return text?.trim() ? { text } : null;
  };
}
