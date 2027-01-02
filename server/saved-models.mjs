// Agents and boilerplates saved before an agent could be set to a tier (designs/architecture/model-tiers.md, “Agents
// already saved”). One still on a model Postbox filled in moves to its harness’s default tier; each other keeps its
// model as one someone named. It runs once for each, as the store loads, since each then has `modelTier`.

import { effortNamedBy, modelDefault } from '../shared/agent-facts.mjs';

/**
 * Every model Postbox ever filled in for a new agent, by its harness. The only dated ids in the code, allowed by the
 * owner: they decide which saved agents move, and never what one runs.
 * @type {Record<string, readonly string[]>}
 */
const FILLED = Object.freeze({
  'claude-code': ['claude-opus-5-5'],
  'antigravity-cli': ['gemini-4-hydrogen-high', 'gemini-3.8-flash-high'],
});

/** Whether a model is the one Postbox filled in for a Claude Code agent, which an old agent may have taken to another harness. @param {string} model */
export const claudeFilled = (model) => FILLED['claude-code'].includes(model);

/**
 * What a saved agent or boilerplate has from now on, or null when it has it already, or no model. A temporary agent’s
 * may be one its parent named, so it never moves. An Antigravity model names its effort, which the tier keeps.
 * @param {any} saved @param {(saved: any, model: string) => any} stored  how a model is stored (personas.mjs)
 */
function settled(saved, stored) {
  if (saved.modelTier || !saved.model || saved.model === 'mock') return null;
  if (saved.child || !FILLED[saved.backend]?.includes(saved.model)) return { ...saved, ...stored(saved, saved.model) };
  const effort = effortNamedBy(saved.backend, saved.model);
  const at = effort ? { ...saved, effort } : saved;
  return { ...at, ...stored(at, modelDefault(saved.backend)) };
}

/** @param {import('./store.mjs').Store} store @param {(saved: any, model: string) => any} stored */
export function settleSavedModels(store, stored) {
  for (const type of /** @type {const} */ (['persona', 'boilerplate']))
    for (const saved of Object.values(store.state[`${type}s`] ?? {})) {
      const next = settled(saved, stored);
      if (next) store.emit(type, next);
    }
}
