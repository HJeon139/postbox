// How the Model field shows a tier, reads it back and says what it means now (designs/architecture/model-tiers.md, “What
// the person sees”). Pure, so it’s tested without a page. An agent’s row has its own words (agent-facts.mjs).

import { modelName } from './agent-facts.mjs';
import { isTier, TIERS } from './model-setting.mjs';
import { familiesOf, listedIn, newest, ownModel, tierIn, tierName } from './model-tiers.mjs';

/** @typedef {import('./model-setting.mjs').Tier} Tier */

/** A setting as the field shows it: a tier by its family, a model as it is. @param {string} backend @param {string} model @param {string[] | null} [listed] */
export const shownModel = (backend, model, listed = null) => (isTier(model) ? tierName(backend, model, listedIn(listed ?? [], backend, model)) : model);

/** What the field’s text sets: a tier by any of its names there, else the model typed. @param {string} backend @param {string} text @returns {string} */
export function readModel(backend, text) {
  const typed = text.trim();
  const same = (/** @type {string} */ family) => newest(family).toLowerCase() === typed.toLowerCase();
  return TIERS.find((tier) => familiesOf(backend, tier).some(same)) ?? typed;
}

/**
 * The tiers to suggest, highest first, each with the model its harness lists for it now. Claude Code takes its three
 * whatever it lists; another harness’s tier is offered only while it lists one of its families.
 * @param {string} backend @param {string[]} listed @param {string} effort @returns {{ tier: Tier, name: string, model: string | null }[]}
 */
export const tiersOffered = (backend, listed, effort) =>
  [...TIERS]
    .reverse()
    .map((tier) => {
      const model = listedIn(listed, backend, tier, effort);
      return { tier, name: tierName(backend, tier, model), model };
    })
    .filter(({ model }) => model || backend === 'claude-code');

/** The model a setting runs now, in the spelling its harness takes. @param {string} backend @param {string} model @param {string[]} listed @param {string} effort @returns {string} */
export const meantNow = (backend, model, listed, effort) => (isTier(model) ? (tierIn(listed, backend, model, effort) ?? ownModel(backend)) : model);

/**
 * What the field says a tier means now, or null for a model, before its harness has listed any, and where Claude Code
 * lists no version of it.
 * @param {string} backend @param {string} model @param {string[] | null} listed @param {{ effort: string, where: string }} at
 */
export function tierLine(backend, model, listed, { effort, where }) {
  if (!isTier(model) || !listed?.length) return null;
  const now = listedIn(listed, backend, model, effort);
  if (now) return `${tierName(backend, model, now)} is ${modelName(backend, now)} ${where} now.`;
  if (backend === 'claude-code') return null;
  const runs = tierIn(listed, backend, model, effort) ?? ownModel(backend);
  const family = tierName(backend, model).replace('Newest ', '');
  return `No ${family} is listed ${where}, so this runs ${modelName(backend, runs)}.`;
}
