// A tier (low, medium or high) as the newest model a harness has of it (designs/architecture/model-tiers.md, “The
// tiers”). Family names are written here; versions and full ids never are, since models come and go. Pure: the server
// works out what a turn runs from it, and the page what a tier means now.

import { newestOf, nextAfter } from './model-family.mjs';
import { TIERS } from './model-setting.mjs';

/** @typedef {import('./model-setting.mjs').Tier} Tier */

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
 * The model a tier means among those a harness lists: Claude Code’s short name, or elsewhere the newest of the tier’s
 * families, else of the next lower tier’s, and never a higher one’s, which costs more than was asked. Null for none.
 * @param {string[]} models @param {string} backend @param {Tier} tier
 * @param {string} [effort]  what it runs at, which an id may name @returns {string | null}
 */
export function tierIn(models, backend, tier, effort = 'medium') {
  if (backend === 'claude-code') return CLAUDE_CODE[tier];
  return newestOf(models, familiesDown(backend, tier), effort, oneModel);
}

/**
 * The model to try when a tier’s, `first`, keeps failing: the next newest of its family, else of the next tier down.
 * @param {string[]} models @param {string} backend @param {Tier} tier @param {string} effort @param {string} first @returns {string | null}
 */
export function nextIn(models, backend, tier, effort, first) {
  if (backend === 'claude-code') return CLAUDE_CODE[TIERS[TIERS.indexOf(tier) - 1]] ?? null;
  return nextAfter(models, familiesDown(backend, tier), effort, first, oneModel);
}

/** A tier’s families, best first, then each lower tier’s. @param {string} backend @param {Tier} tier @returns {string[][]} */
function familiesDown(backend, tier) {
  if (!Object.hasOwn(FAMILIES, backend)) return [];
  const down = TIERS.slice(0, TIERS.indexOf(tier) + 1).reverse();
  return down.flatMap((t) => FAMILIES[backend][t]).map((name) => [name]);
}
