// A tier (low, medium or high) as the newest model a harness has of it (designs/architecture/model-tiers.md, “The
// tiers”). Family names are written here; versions and full ids never are, since models come and go.

import { familyModel } from './model-family.mjs';

/** @typedef {'low' | 'medium' | 'high'} Tier */

/** Lowest first. @type {readonly Tier[]} */
const TIERS = ['low', 'medium', 'high'];

/** Claude Code’s own short names: it picks each one’s version itself, here and on a host, so no list is read. */
const CLAUDE_CODE = Object.freeze({ low: 'haiku', medium: 'sonnet', high: 'opus' });

/** The families of each tier, best first, as a model’s id names them. @type {Record<string, Record<Tier, string[]>>} */
const FAMILIES = {
  codex: { low: ['luna'], medium: ['sol', 'terra'], high: ['astra'] },
  'antigravity-cli': { low: ['helium', 'hydrogen'], medium: ['neon'], high: ['carbon'] },
  'kiro-cli': { low: ['haiku'], medium: ['sonnet'], high: ['opus'] },
};

/** Antigravity’s orchestrator ids pair two models, and one’s family is in the name. @param {string} id */
const oneModel = (id) => !id.includes('orchestrator');

/**
 * The model a tier means on a harness, where the agent runs: Claude Code’s short name, or elsewhere the newest listed of
 * the tier’s families, else of the next lower tier’s, and never a higher one’s, which costs more than was asked. Null
 * when it lists none of them, or can’t list.
 * @param {any} rt @param {string} backend @param {any} persona  the agent’s, for the host it runs on @param {Tier} tier
 * @param {string} [effort]  what it runs at, which an id may name @returns {Promise<string | null>}
 */
export async function tierModel(rt, backend, persona, tier, effort = 'medium') {
  if (backend === 'claude-code') return CLAUDE_CODE[tier];
  if (!Object.hasOwn(FAMILIES, backend)) return null;
  const down = TIERS.slice(0, TIERS.indexOf(tier) + 1).reverse();
  const families = down.flatMap((t) => FAMILIES[backend][t]).map((name) => [name]);
  return familyModel(rt, backend, persona, families, effort, oneModel);
}
