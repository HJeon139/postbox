// The environment of the Postbox a UAT run starts and restarts (tools/uat-run.mjs): the gate’s, where each backend’s
// streams are recorded, recording mode for each turn’s prompt, and what the scenario sets.

import { gitRemoteEnv, onlyClaude } from './git-remote.mjs';
import { noGithubEnv, preflightRun } from './github-guard.mjs';
import { outsideEnv } from './offline-run.mjs';
import { passedEnv } from './passed-env.mjs';
import { chainLimitEnv } from './scenario.mjs';

/**
 * @param {{ gate: { env: Record<string, string> }, paths: Record<string, string>, scenario: any, dir: string,
 *   faults: { env: Record<string, string> } | null, from?: NodeJS.ProcessEnv }} o  from: the runner’s own environment,
 *   of which the run gets what passedEnv lets through
 * @returns {Record<string, string|undefined>}  the whole environment, nothing to spread over another
 */
export const runEnv = ({ gate, paths, scenario, dir, faults, from = process.env }) => ({
  ...passedEnv(scenario, from), // first, so what the run sets itself stays
  ...gate.env,
  POSTBOX_CLAUDE_RECORD: paths.streams,
  POSTBOX_KIRO_RECORD: paths.kiroStreams,
  POSTBOX_AGY_RECORD: paths.agyStreams,
  POSTBOX_CODEX_RECORD: paths.codexStreams,
  POSTBOX_UAT_RECORD: '1', // each turn’s prompt, in data/prompts.jsonl (server/turn-prompt.mjs, #1528)
  POSTBOX_RUN_CLOCK: '1', // run clocks, for a timed trial (#1526): off in every other Postbox
  POSTBOX_RUN: '1', // for a login profile to test (passed-env.mjs): every agent’s shell keeps it, and Postbox doesn’t read it
  ...skillsEnv(scenario),
  ...chainLimitEnv(scenario), // the scenario’s `- chain-limit:` (#508), for the Postbox this run starts and restarts
  ...noGithubEnv(scenario, dir), // every run’s agents have no gh login and no network git, unless `- github: real` says so
  ...gitRemoteEnv(scenario, dir), // `- seed: git-remote`’s guards (#305): the agents’ git reaches no network remote, and their gh is a fake
  ...outsideEnv(scenario, dir),
  ...onlyClaude(scenario),
  ...faults?.env,
});

/**
 * The run’s environment, once its guards hold on it (preflightRun): what the runner starts and restarts Postbox with, so
 * nothing starts on an environment that wasn’t checked. @param {Parameters<typeof runEnv>[0]} o
 */
export function checkedEnv(o) {
  const env = runEnv(o);
  preflightRun(o.scenario, o.paths.workspace, o.dir, env);
  return env;
}

/** `- skills: off` (#206): Postbox starts with no skills of its own for its agents, for a baseline. */
export const skillsEnv = (scenario) => (scenario.skills === 'off' ? { POSTBOX_AGENT_SKILLS: 'off' } : {});
