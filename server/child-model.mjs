// Whether the model an agent names for a temporary one is one its harness has (#1614; designs/architecture/child-sessions.md,
// “What it may do”). Agents know the names of many models, and not which harness runs which: one on Claude Code started
// two there on a GPT and a Qwen model, which could never answer.

import { bareModel } from '../shared/agent-facts.mjs';
import { cantRunOn, HARNESSES, harnessName } from './child-harness.mjs';

/** The short names Claude Code takes for the latest model of each family. */
const SHORT = new Set(['opus', 'sonnet', 'haiku', 'fable']);

/**
 * Whether a model is one of a list’s: by its name, its short one, or the same one with or without its date.
 * @param {string} backend @param {string[]} models @param {string} asked
 */
function among(backend, models, asked) {
  const name = bareModel(asked);
  if (backend === 'claude-code' && SHORT.has(name)) return true;
  return models.map(bareModel).some((m) => m === name || m.startsWith(`${name}-`) || name.startsWith(`${m}-`));
}

/**
 * Which other harness has a model, or which others can be named: an agent whose tool list is from before start_agent took a
 * harness learns here that it can name one (#2403). @param {any} rt @param {string} backend @param {any} parent @param {string} model
 */
function whereElse(rt, backend, parent, model) {
  const others = HARNESSES.filter((b) => b !== backend && !cantRunOn(rt, b, parent));
  const has = others.find((b) => rt.adapters.get(b).capabilities?.models?.includes(model));
  if (has) return ` ${harnessName(has)} has it: name \`harness\` ${has} too.`;
  return others.length ? ` To use another harness’s model, name \`harness\` too: ${others.join(', ')}.` : '';
}

/**
 * Why a child can’t run on the model its parent names, or null. One its harness can’t list now starts, as does one that
 * has answered there before: a harness may run a model it doesn’t list.
 * @param {any} rt @param {string} backend @param {any} parent  its persona @param {string} [model]
 * @returns {Promise<string | null>}
 */
export async function cantUse(rt, backend, parent, model) {
  if (!model || model === 'small' || !rt.adapters.models || (backend === parent.backend && model === parent.model)) return null;
  const { models = [], ran } = await rt.adapters.models.list(backend, parent.remote?.hostId ?? null).catch(() => ({}));
  if (!models.length || ran?.[model]?.ended === 'answered' || among(backend, models, model)) return null;
  const where = whereElse(rt, backend, parent, model);
  const left = backend === parent.backend ? 'yours' : 'its own';
  return `${harnessName(backend)} has no model “${model}”.${where} It has: ${models.join(', ')}. Leave \`model\` out for ${left}.`;
}
