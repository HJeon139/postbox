// A tier (low, medium or high) as the newest model a harness has of it (designs/architecture/model-tiers.md, “The
// tiers”). Family names are written here; versions and full ids never are, since models come and go. Pure: the server
// works out what a turn runs from it, and the page what a tier means now.

import { namesFamily, newestOf, nextAfter } from './model-family.mjs';
import { isTier, TIERS } from './model-setting.mjs';

/** @typedef {import('./model-setting.mjs').Tier} Tier */

/** Claude Code’s own short names: it picks each one’s version itself, here and on a host, so no list is read. */
const CLAUDE_CODE = Object.freeze({ low: 'haiku', medium: 'sonnet', high: 'opus' });

/** The families of each tier, best first, as a model’s id names them. @type {Record<string, Record<Tier, string[]>>} */
const FAMILIES = {
  'claude-code': { low: ['haiku'], medium: ['sonnet'], high: ['opus'] },
  codex: { low: ['luna'], medium: ['sol', 'terra'], high: ['astra'] },
  'antigravity-cli': { low: ['helium', 'hydrogen'], medium: ['neon'], high: ['carbon'] },
  'kiro-cli': { low: ['haiku'], medium: ['sonnet'], high: ['opus'] },
};

/** What runs an agent that names no model: Claude Code’s high, else the harness’s own default. Antigravity’s has no name. @type {Record<string, string>} */
const OWN = { codex: 'auto', 'kiro-cli': 'auto', 'antigravity-cli': '' };
/** @param {string} backend @returns {string} */
export const ownModel = (backend) => (Object.hasOwn(OWN, backend) ? OWN[backend] : CLAUDE_CODE.high);

/** What a new agent starts on. Kiro’s own default, `auto`, picks a model for each request. @type {Record<string, string>} */
const NEW_AGENT = { 'claude-code': 'high', codex: 'high', 'antigravity-cli': 'medium', 'kiro-cli': 'auto' };

/**
 * The model a new agent starts on: its harness’s default tier, or a model its harness lists where that isn’t a tier.
 * @param {string} backend @param {string[] | null} [listed]  null before it has listed any @returns {string}
 */
export function newAgentModel(backend, listed = null) {
  const start = Object.hasOwn(NEW_AGENT, backend) ? NEW_AGENT[backend] : null;
  if (isTier(start) || !listed?.length || (start && listed.includes(start))) return start ?? ownModel(backend);
  return listed[0];
}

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

/**
 * The model of a tier’s own families that a harness lists now, never a lower tier’s, or null: what the page offers and
 * names. @param {string[]} models @param {string} backend @param {Tier} tier @param {string} [effort] @returns {string | null}
 */
export const listedIn = (models, backend, tier, effort = 'medium') =>
  newestOf(
    models,
    familiesOf(backend, tier).map((name) => [name]),
    effort,
    oneModel,
  );

/** The tier’s families there, best first. @param {string} backend @param {Tier} tier @returns {string[]} */
export const familiesOf = (backend, tier) => (Object.hasOwn(FAMILIES, backend) ? FAMILIES[backend][tier] : []);

/** The family of the tier that a model is of, or undefined. @param {string} backend @param {Tier} tier @param {string | null} [model] */
export const familyIn = (backend, tier, model) => familiesOf(backend, tier).find((name) => model && namesFamily([name])(model));

/**
 * A tier as people read it, by the family it means there, since low, medium and high are efforts too: “Newest Opus”.
 * @param {string} backend @param {Tier} tier @param {string | null} [model]  one it means, where the tier has two families
 */
export const tierName = (backend, tier, model = null) => newest(familyIn(backend, tier, model) ?? familiesOf(backend, tier)[0] ?? tier);
/** @param {string} family */
export const newest = (family) => `Newest ${family[0].toUpperCase()}${family.slice(1)}`;

/** A tier’s families, best first, then each lower tier’s. @param {string} backend @param {Tier} tier @returns {string[][]} */
function familiesDown(backend, tier) {
  const down = TIERS.slice(0, TIERS.indexOf(tier) + 1).reverse();
  return down.flatMap((t) => familiesOf(backend, t)).map((name) => [name]);
}
