// Opens a Codex thread for the conformance probe (#585) the way Postbox’s adapter does: through openCodexThread, with
// the params codexOpenConfig builds. So a change to the field the guide goes in, as in #584, reaches the probe too.

import { codexOpenConfig, openCodexThread } from '../../server/adapters/codex-thread.mjs';
import { POSTBOX_SKILLS } from '../../server/adapters/skill-config.mjs';

/**
 * Starts a thread, resumes `sourceThreadId`, or forks it at `forkTurnId`, with `guide` as Postbox gives it. The
 * probe checks the guide alone, so it opens as a persona with every Postbox skill off, which sends no skills root
 * (#207). `state`: the agent’s saved state, shared by a probe’s steps as Postbox keeps it between turns, so a resume
 * knows which guide the thread already has (#2006); the open counts as accepted, as a turn/start would. Resolves with
 * the opened thread’s answer.
 * @param {(method: string, params?: any) => Promise<any>} request
 * @param {{ cwd: string, guide: string, sourceThreadId?: string, forkTurnId?: string, state?: Record<string, any> }} open
 */
export async function openThread(request, { cwd, guide, sourceThreadId, forkTurnId, state = {} }) {
  const saveState = (/** @type {Record<string, any>} */ patch) => Object.assign(state, patch);
  const ctx = { remote: null, persona: { skillsOff: [...POSTBOX_SKILLS] }, signal: new AbortController().signal, state, saveState };
  const fork = forkTurnId ? { turnId: forkTurnId } : undefined;
  const { opened, rememberGuide } = await openCodexThread(ctx, request, { sourceThreadId, fork, cwd, model: undefined, openConfig: codexOpenConfig(guide) });
  rememberGuide();
  return opened;
}
