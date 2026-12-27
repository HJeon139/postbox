// Which harness a temporary agent runs on (#1614; designs/architecture/child-sessions.md, “What it may do”): its parent’s,
// or any other here. It has its parent’s permissions, and its harness’s own auto mode decides each call, as for any agent.

import { BACKEND_NAMES, codexDefault, MODEL_CHARS } from '../shared/agent-facts.mjs';

/** The harnesses an agent may name for one. */
export const HARNESSES = Object.freeze(['claude-code', 'codex', 'kiro-cli', 'antigravity-cli']);

/**
 * What a child runs with: the model its parent names; for `small`, the low-cost one its harness lists now (child-small.mjs),
 * at low effort, or its harness’s own when it lists none; else its parent’s model and effort, on the same harness; else
 * nothing, for that harness’s own.
 * @param {string} backend @param {any} parent @param {string} [model] @param {string | null} [small]  what `small` is now
 * @param {string | null} [ran]  the model its parent’s turn reported running (se.lastModel), if any
 */
export function runsOn(backend, parent, model, small = null, ran = null) {
  if (model === 'small') return small ? { model: small, effort: 'low' } : { effort: 'low' };
  const like = backend === parent.backend ? { model: sameRoute(parent, ran), effort: parent.effort, contextWindow: parent.contextWindow ?? null } : {};
  return model ? { ...like, model } : like;
}

/**
 * The model a child on its parent’s harness names: for a parent on Codex’s default, the route its turn reported
 * (designs/architecture/child-sessions.md, “On its parent’s harness”).
 * @param {any} parent @param {string | null} ran
 */
const sameRoute = (parent, ran) => (ran && ran.length < MODEL_CHARS - 1 && codexDefault(parent.backend, parent.model) ? ran : parent.model);

/** @param {string} backend @returns {string} */
export const harnessName = (backend) => /** @type {Record<string, string>} */ (BACKEND_NAMES)[backend] ?? backend;

/** Whether a harness is where an agent runs: on this computer, or on its host. @param {any} rt @param {string} backend @param {any} parent */
export function runsWhere(rt, backend, parent) {
  if (!parent.remote) return rt.adapters.runsHere(backend);
  try {
    return Boolean(rt.placement.placement(parent.remote, backend));
  } catch {
    return false; // placement says why, for a person who chose it; the agent gets the list of those it can name
  }
}

/**
 * Why a child can’t run on a harness, or null. Codex can’t turn off a tool that’s unticked for its parent: the shell, or
 * the web in Run everything, where it has no sandbox. @param {any} rt @param {string} backend @param {any} parent  its
 * persona, as it would be where the child runs @param {string | null} [elsewhere]  the name of that computer, when it isn’t
 * its parent’s: even its parent’s harness may not be there
 */
export function cantRunOn(rt, backend, parent, elsewhere = null) {
  if (backend === parent.backend && !elsewhere) return null;
  const runs = (/** @type {string} */ b) => runsWhere(rt, b, parent);
  const there = elsewhere ?? (parent.remote ? 'your host' : 'this computer');
  if (!HARNESSES.includes(backend) || !runs(backend))
    return `${HARNESSES.includes(backend) ? `${harnessName(backend)} isn’t on ${there}` : `There’s no harness called “${backend}”`}. ${elsewhere ? `On ${elsewhere}` : 'Here'}: ${HARNESSES.filter(runs).join(', ') || 'none'}.`;
  const off = (/** @type {string} */ id) => !parent.tools?.includes(id);
  if (backend === 'codex' && (off('shell') || (off('web.fetch') && parent.permissionMode === 'bypass')))
    return 'Codex can’t turn off a tool that’s off for you. Leave `harness` out, or name another.';
  return null;
}
