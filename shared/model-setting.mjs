// What an agent’s model is set to: a tier, whose model Postbox works out as each process starts, or a model someone named
// (designs/architecture/model-tiers.md, “What is stored”). Pure, so the page and the server read a record the same way.

/** @typedef {'low' | 'medium' | 'high'} Tier */

/** Lowest first. @type {readonly Tier[]} */
export const TIERS = Object.freeze(['low', 'medium', 'high']);

/** Whether a model as it was given is a tier. @param {unknown} v @returns {v is Tier} */
export const isTier = (v) => TIERS.includes(/** @type {any} */ (v));

/**
 * The tier an agent or a boilerplate is set to, or null for a named model. A stored tier holds only while `model` is what
 * Postbox filled in with it: an older Postbox changes `model` alone, and that choice wins. An agent’s turn has its tier
 * as `setting`, beside the model it means now (Personas.forSession).
 * @param {any} p @returns {Tier | null}
 */
export function tierOf(p) {
  if (isTier(p?.setting)) return p.setting;
  const t = p?.modelTier;
  return isTier(t?.tier) && p.model === t.filled ? t.tier : null;
}

/** What tells one setting from another: the tier, whatever it means now, or the named model. @param {any} p */
export const settingOf = (p) => tierOf(p) ?? p?.model;
