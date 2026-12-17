// Which harness a temporary agent runs on (#1614; designs/architecture/child-sessions.md, “What it may do”): its parent’s,
// or any other here. It has its parent’s permissions, and its harness’s own auto mode decides each call, as for any agent.

import { BACKEND_NAMES } from '../shared/agent-facts.mjs';

/** The harnesses an agent may name for one. */
export const HARNESSES = Object.freeze(['claude-code', 'codex', 'kiro-cli', 'antigravity-cli']);

/**
 * Each harness’s low-cost model, which an agent names as `small` to run or find something (the owner, 16 December 2026: “for simple
 * jobs, it should prefer low cost models like haiku, luna, or hydrogen”). Agents don’t know the ids, and one that guesses
 * wrong starts a child that fails.
 */
const SMALL = /** @type {Record<string, string>} */ ({
  'claude-code': 'claude-haiku-5-5',
  codex: 'gpt-6-luna',
  'kiro-cli': 'claude-haiku-4.5',
  'antigravity-cli': 'gemini-4-hydrogen-low',
});

/**
 * What a child runs with: the model its parent names; else its parent’s model and effort, on the same harness; else
 * nothing, for that harness’s own. A small one runs at low effort.
 * @param {string} backend @param {any} parent @param {string} [model]
 */
export function runsOn(backend, parent, model) {
  if (model === 'small' && SMALL[backend]) return { model: SMALL[backend], effort: 'low' };
  const like = backend === parent.backend ? { model: parent.model, effort: parent.effort, contextWindow: parent.contextWindow ?? null } : {};
  return model && model !== 'small' ? { ...like, model } : like;
}

/** @param {string} backend @returns {string} */
export const harnessName = (backend) => /** @type {Record<string, string>} */ (BACKEND_NAMES)[backend] ?? backend;

/** Whether a harness is where an agent runs: on this computer, or on its host. @param {any} rt @param {string} backend @param {any} parent */
function runsWith(rt, backend, parent) {
  if (!parent.remote) return rt.adapters.runsHere(backend);
  try {
    return Boolean(rt.placement.placement(parent.remote, backend));
  } catch {
    return false; // placement says why, for a person who chose it; the agent gets the list of those it can name
  }
}

/**
 * Why a child can’t run on a harness, or null. Codex can’t turn off a tool that’s unticked for its parent: the shell, or
 * the web in Run everything, where it has no sandbox. @param {any} rt @param {string} backend @param {any} parent  its persona
 */
export function cantRunOn(rt, backend, parent) {
  if (backend === parent.backend) return null;
  const runs = (/** @type {string} */ b) => runsWith(rt, b, parent);
  if (!HARNESSES.includes(backend) || !runs(backend))
    return `${HARNESSES.includes(backend) ? `${harnessName(backend)} isn’t on ${parent.remote ? 'your host' : 'this computer'}` : `There’s no harness called “${backend}”`}. Here: ${HARNESSES.filter(runs).join(', ')}.`;
  const off = (/** @type {string} */ id) => !parent.tools?.includes(id);
  if (backend === 'codex' && (off('shell') || (off('web.fetch') && parent.permissionMode === 'bypass')))
    return 'Codex can’t turn off a tool that’s off for you. Leave `harness` out, or name another.';
  return null;
}
