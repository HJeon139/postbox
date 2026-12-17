// Which harness a temporary agent runs on (#1614; designs/architecture/child-sessions.md, “What it may do”): its parent’s,
// or any other here. It has its parent’s permissions, and its harness’s own auto mode decides each call, as for any agent.

import { BACKEND_NAMES } from '../shared/agent-facts.mjs';

/** The harnesses an agent may name for one. */
export const HARNESSES = Object.freeze(['claude-code', 'codex', 'kiro-cli', 'antigravity-cli']);

/** @param {string} backend @returns {string} */
export const harnessName = (backend) => /** @type {Record<string, string>} */ (BACKEND_NAMES)[backend] ?? backend;

/**
 * Why a child can’t run on a harness, or null. Codex can’t turn off a tool that’s unticked for its parent: the shell, or
 * the web in Run everything, where it has no sandbox. @param {any} rt @param {string} backend @param {any} parent  its persona
 */
export function cantRunOn(rt, backend, parent) {
  if (backend === parent.backend) return null;
  if (!HARNESSES.includes(backend) || !rt.adapters.runsHere(backend)) {
    const here = HARNESSES.filter((b) => rt.adapters.runsHere(b)).join(', ');
    return `${HARNESSES.includes(backend) ? `${harnessName(backend)} isn’t on this computer` : `There’s no harness called “${backend}”`}. Here: ${here}.`;
  }
  const off = (/** @type {string} */ id) => !parent.tools?.includes(id);
  if (backend === 'codex' && (off('shell') || (off('web.fetch') && parent.permissionMode === 'bypass')))
    return 'Codex can’t turn off a tool that’s off for you. Leave `harness` out, or name another.';
  return null;
}
