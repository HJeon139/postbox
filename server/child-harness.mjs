// Which harness a temporary agent runs on (#1614; designs/architecture/child-sessions.md, “What it may do”): its parent’s,
// or any other here. It has its parent’s permissions, and its harness’s own auto mode decides each call, as for any agent.

import { BACKEND_NAMES, codexDefault, MODEL_CHARS } from '../shared/agent-facts.mjs';
import { usernsAdvice } from '../shared/host-userns.mjs';
import { tierOf } from '../shared/model-setting.mjs';
import { ownModel } from '../shared/model-tiers.mjs';

/** The harnesses an agent may name for one. */
export const HARNESSES = Object.freeze(['claude-code', 'codex', 'kiro-cli', 'antigravity-cli']);

/**
 * What a child runs with: the model its parent names; for `small`, the low tier (model-tiers.mjs), at low effort, or its harness’s own when it lists none; else its parent’s tier or model, and effort, on the same harness; else
 * nothing, for that harness’s own.
 * @param {string} backend @param {any} parent @param {string} [model] @param {string | null} [small]  what `small` is now
 * @param {string | null} [ran]  the model its parent’s turn reported running (se.lastModel), if any
 */
export function runsOn(backend, parent, model, small = null, ran = null) {
  // Its own by name: naming none would start it on the harness’s default tier, which may be its costliest.
  if (model === 'small') return { model: small ? 'low' : ownModel(backend), effort: 'low' };
  const like = backend === parent.backend ? { model: sameRoute(parent, ran), effort: parent.effort, contextWindow: parent.contextWindow ?? null } : {};
  return model ? { ...like, model } : like;
}

/**
 * The model a child on its parent’s harness names: its parent’s tier, or exact model; for a parent on Codex’s default, the route its turn reported
 * (designs/architecture/child-sessions.md, “On its parent’s harness”).
 * @param {any} parent @param {string | null} ran
 */
const sameRoute = (parent, ran) => tierOf(parent) ?? (ran && ran.length < MODEL_CHARS - 1 && codexDefault(parent.backend, parent.model) ? ran : parent.model);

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

/** The problem that stops this sandbox, if any (#2888). @param {string} backend @param {string} mode */
export function sandboxProblem(backend, mode) {
  if (backend === 'codex' && mode !== 'bypass') return 'userns-codex';
  if (backend === 'antigravity-cli' && mode === 'auto') return 'userns-antigravity';
  return null;
}

/** @param {string} backend @param {any} parent */
function toolsOff(backend, parent) {
  const off = (/** @type {string} */ id) => !parent.tools?.includes(id);
  return backend === 'codex' && (off('shell') || (off('web.fetch') && parent.permissionMode === 'bypass'));
}

/** Only a known code selects local instructions. The host’s paths and messages are untrusted.
 * @param {any} rt @param {string} backend @param {any} parent
 */
export function sandboxRefusal(rt, backend, parent) {
  const status = parent.remote && rt.hosts?.status(parent.remote.hostId);
  const welcome = status?.welcome;
  if (!welcome?.problems?.length) return null;
  const blocked = (/** @type {string} */ b) => {
    const code = sandboxProblem(b, parent.permissionMode);
    return code && welcome.problems.some((/** @type {any} */ p) => p.code === code) ? code : null;
  };
  const code = blocked(backend);
  const advice = code && usernsAdvice(code);
  if (!advice) return null;
  const others = HARNESSES.filter((b) => {
    if (blocked(b) || toolsOff(b, parent) || !runsWhere(rt, b, parent)) return false;
    return !status.signIns?.harnesses.some((/** @type {any} */ h) => h.name === b && h.state === 'signed-out');
  });
  const next = others.length
    ? `Unless the person asked for that harness, continue now in the same permission mode. Choose from ${others.join(', ')}.`
    : 'No other harness is available there in the same permission mode. Continue what you can yourself.';
  return [
    advice.reason,
    'Recommend this narrow fix to the person once in your message, with the script below. Tell the person to start /bin/sh on the host first, then paste the script there. It loosens a security setting and needs administrator rights. Ask for the person’s explicit approval and wait for it before changing host security.',
    advice.command,
    next,
  ].join('\n\n');
}

/**
 * Why a child can’t run on a harness, or null. Codex can’t turn off a tool that’s unticked for its parent: the shell, or
 * the web in Run everything, where it has no sandbox. @param {any} rt @param {string} backend @param {any} parent  its
 * persona, as it would be where the child runs @param {string | null} [elsewhere]  the name of that computer, when it isn’t
 * its parent’s: even its parent’s harness may not be there
 */
export function cantRunOn(rt, backend, parent, elsewhere = null) {
  const refusal = sandboxRefusal(rt, backend, parent);
  if (refusal) return refusal;
  if (backend === parent.backend && !elsewhere) return null;
  const runs = (/** @type {string} */ b) => runsWhere(rt, b, parent);
  const there = elsewhere ?? (parent.remote ? 'your host' : 'this computer');
  if (!HARNESSES.includes(backend) || !runs(backend))
    return `${HARNESSES.includes(backend) ? `${harnessName(backend)} isn’t on ${there}` : `There’s no harness called “${backend}”`}. ${elsewhere ? `On ${elsewhere}` : 'Here'}: ${HARNESSES.filter(runs).join(', ') || 'none'}.`;
  if (toolsOff(backend, parent)) return 'Codex can’t turn off a tool that’s off for you. Leave `harness` out, or name another.';
  return null;
}
