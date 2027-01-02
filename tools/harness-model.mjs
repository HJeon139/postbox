// The model a tool’s agents run on: a tier as the newest model its harness lists now, by its full id, so a run uses one
// model from start to end and its record names it; or any other model as it was given
// (designs/architecture/model-tiers.md, “What holds it”). Listing models runs none.

import { findAgy } from '../server/adapters/agy-cli-probes.mjs';
import { findClaude } from '../server/adapters/claude-bin.mjs';
import { findCodex } from '../server/adapters/codex-models.mjs';
import { findKiro } from '../server/adapters/kiro-cli-models.mjs';
import { agyModels, claudeModels, codexModels, kiroModels } from '../server/remote/host/harness-models.mjs';
import { isTier } from '../shared/model-setting.mjs';
import { listedIn, tierIn } from '../shared/model-tiers.mjs';

/** What each harness lists. @type {Record<string, () => Promise<string[]>>} */
const LISTS = {
  'claude-code': () => claudeModels(findClaude()),
  codex: () => codexModels(findCodex()),
  'antigravity-cli': () => agyModels(findAgy()),
  'kiro-cli': () => kiroModels(findKiro()),
};

/**
 * @param {string} harness @param {string} model  a tier, or a model its harness takes
 * @param {() => Promise<string[]>} [list]  its harness’s models @returns {Promise<string>}
 */
export async function modelFor(harness, model, list = LISTS[harness]) {
  if (!isTier(model)) return model;
  const models = await list();
  // Claude Code’s short name, when its list doesn’t say which version that is.
  const means = listedIn(models, harness, model) ?? tierIn(models, harness, model);
  if (!means) throw new Error(`${harness} lists no model for its ${model} tier. Name one.`);
  return means;
}
