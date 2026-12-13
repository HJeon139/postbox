// The environment of the Postbox a UAT run starts and restarts (tools/uat-run.mjs): the gate’s, where each backend’s
// streams are recorded, recording mode for each turn’s prompt, and what the scenario sets.

import { join } from 'node:path';
import { findClaude } from '../../server/adapters/claude-code.mjs';
import { gitRemoteEnv } from './git-remote.mjs';
import { noGithubEnv } from './github-guard.mjs';
import { chainLimitEnv } from './scenario.mjs';

/**
 * @param {{ gate: { env: Record<string, string> }, paths: Record<string, string>, scenario: any, dir: string,
 *   faults: { env: Record<string, string> } | null }} o
 * @returns {Record<string, string>}
 */
export const runEnv = ({ gate, paths, scenario, dir, faults }) => ({
  ...gate.env,
  POSTBOX_CLAUDE_RECORD: paths.streams,
  POSTBOX_KIRO_RECORD: paths.kiroStreams,
  POSTBOX_AGY_RECORD: paths.agyStreams,
  POSTBOX_CODEX_RECORD: paths.codexStreams,
  POSTBOX_UAT_RECORD: '1', // each turn’s prompt, in data/prompts.jsonl (server/turn-prompt.mjs, #1528)
  POSTBOX_RUN_CLOCK: '1', // run clocks, for a timed trial (#1526): off in every other Postbox
  ...skillsEnv(scenario),
  ...chainLimitEnv(scenario), // the scenario’s `- chain-limit:` (#508), for the Postbox this run starts and restarts
  ...noGithubEnv(scenario, dir), // every run’s agents have no gh login and no network git, unless `- github: real` says so
  ...gitRemoteEnv(scenario, dir), // `- seed: git-remote`’s guards (#305): the agents’ git reaches no network remote, and their gh is a fake
  ...outsideEnv(scenario),
  ...faults?.env,
});

/**
 * `- outside: none`: Postbox’s Claude Code is the offline launcher, with the real one behind it. A scenario that also
 * arms a fault, or puts an agent on another backend, is refused: the launcher covers Claude Code alone, and one
 * launcher stands in front of a CLI. @param {any} scenario @returns {Record<string, string>}
 */
export function outsideEnv(scenario) {
  if (scenario.outside !== 'none') return {};
  const other = Object.values(scenario.backends ?? {}).some((/** @type {any} */ b) => b.backend !== 'claude-code');
  if (other || (scenario.phases ?? []).some((/** @type {any} */ p) => p.fault))
    throw new Error('`- outside: none` covers Claude Code agents with no fault: take the other backend or the fault out of the scenario.');
  return { POSTBOX_CLAUDE_BIN: join(import.meta.dirname, 'offline-launcher.mjs'), POSTBOX_UAT_REAL_BIN: findClaude(process.env) };
}

/** `- skills: off` (#206): Postbox starts with no skills of its own for its agents, for a baseline. */
export const skillsEnv = (scenario) => (scenario.skills === 'off' ? { POSTBOX_AGENT_SKILLS: 'off' } : {});
