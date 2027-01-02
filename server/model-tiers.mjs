// A tier (low, medium or high) as the newest model a harness has of it (designs/architecture/model-tiers.md, “The
// tiers”). Family names are written here; versions and full ids never are, since models come and go.

import { TIERS } from '../shared/model-setting.mjs';
import { newestOf, nextAfter } from './model-family.mjs';
import { hostOf } from './remote/placement.mjs';

/** @typedef {import('../shared/model-setting.mjs').Tier} Tier */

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

/** What a harness runs when it lists none of a tier’s families: its own default. Antigravity names none. @type {Record<string, string>} */
const OWN = { codex: 'auto', 'kiro-cli': 'auto' };

/**
 * The model a tier means among those a harness lists: Claude Code’s short name, or elsewhere the newest of the tier’s
 * families, else of the next lower tier’s, and never a higher one’s, which costs more than was asked. Null for none.
 * @param {string[]} models @param {string} backend @param {Tier} tier
 * @param {string} [effort]  what it runs at, which an id may name @returns {string | null}
 */
function tierIn(models, backend, tier, effort = 'medium') {
  if (backend === 'claude-code') return CLAUDE_CODE[tier];
  return newestOf(models, familiesDown(backend, tier), effort, oneModel);
}

/**
 * The model to try when a tier’s, `first`, keeps failing: the next newest of its family, else of the next tier down.
 * @param {string[]} models @param {string} backend @param {Tier} tier @param {string} effort @param {string} first @returns {string | null}
 */
function nextIn(models, backend, tier, effort, first) {
  if (backend === 'claude-code') return CLAUDE_CODE[TIERS[TIERS.indexOf(tier) - 1]] ?? null;
  return nextAfter(models, familiesDown(backend, tier), effort, first, oneModel);
}

/** A tier’s families, best first, then each lower tier’s. @param {string} backend @param {Tier} tier @returns {string[][]} */
function familiesDown(backend, tier) {
  if (!Object.hasOwn(FAMILIES, backend)) return [];
  const down = TIERS.slice(0, TIERS.indexOf(tier) + 1).reverse();
  return down.flatMap((t) => FAMILIES[backend][t]).map((name) => [name]);
}

/**
 * The model a tier means on a harness, where the agent runs, or null when it lists none of its families, or can’t list.
 * It reads the last list, and waits only for a harness that has never listed.
 * @param {any} rt @param {string} backend @param {any} persona  the agent’s, for the host it runs on @param {Tier} tier
 * @param {string} [effort] @returns {Promise<string | null>}
 */
export async function tierModel(rt, backend, persona, tier, effort) {
  // Claude Code’s needs no list, so a harness that hangs holds nothing up.
  const listed = backend === 'claude-code' ? null : await rt.adapters.models?.list?.(backend, hostOf(persona), { wait: false }).catch(() => null);
  return tierIn(Array.isArray(listed?.models) ? listed.models : [], backend, tier, effort);
}

/**
 * The model an agent’s tier means now, from the last list and without waiting, or the harness’s own default. One that
 * keeps failing there is passed over (ModelRuns.passesOver).
 * @param {import('./adapters/adapter.mjs').AdapterRegistry} adapters @param {any} persona @param {Tier} tier @returns {string}
 */
export function modelNow(adapters, persona, tier) {
  const { backend, effort } = persona;
  const host = hostOf(persona);
  const models = adapters.models?.last(backend, host) ?? [];
  const first = tierIn(models, backend, tier, effort);
  if (!first) return OWN[backend] ?? '';
  const next = nextIn(models, backend, tier, effort, first);
  return next && adapters.models?.runs?.passesOver(backend, host, first, next) ? next : first;
}
