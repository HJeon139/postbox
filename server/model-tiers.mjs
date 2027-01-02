// The model a tier means for an agent, where it runs: its harness’s last list, read through the tiers (shared/model-tiers.mjs).

import { nextIn, tierIn } from '../shared/model-tiers.mjs';
import { hostOf } from './remote/placement.mjs';

/** @typedef {import('../shared/model-setting.mjs').Tier} Tier */

/** What a harness runs when it lists none of a tier’s families: its own default. Antigravity names none. @type {Record<string, string>} */
const OWN = { codex: 'auto', 'kiro-cli': 'auto' };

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
