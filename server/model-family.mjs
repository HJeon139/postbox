// The newest model of a family that an agent’s harness lists where it runs (shared/model-family.mjs).

import { newestOf } from '../shared/model-family.mjs';

/**
 * The newest model a harness lists of the first of `families` it lists any of, or null when it lists none, or can’t
 * list: a tier’s (model-tiers.mjs), and the advisor’s strongest (child-advisor.mjs). It reads the last list, which each turn
 * keeps current (model-refresh.mjs), and waits only for a harness that has never listed.
 * @param {any} rt @param {string} backend @param {any} persona  the agent’s, for the host it runs on
 * @param {string[][]} families  best first, each the names a model’s id may have for it @param {string} effort  what it runs at, which an id may name
 * @param {(id: string) => boolean} [keep]  the listed models it may pick
 * @returns {Promise<string | null>}
 */
export async function familyModel(rt, backend, persona, families, effort, keep) {
  const listed = await rt.adapters.models?.list?.(backend, persona.remote?.hostId ?? null, { wait: false }).catch(() => null);
  return newestOf(Array.isArray(listed?.models) ? listed.models : [], families, effort, keep);
}
