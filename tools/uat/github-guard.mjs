// What keeps a UAT run’s agents from changing the person’s real GitHub, unless the scenario says `- github: real`
// (tests/uat/e2e/README.md, “What keeps a run’s agents off GitHub”). It isn’t containment: the guard is environment
// the agent’s own shell inherits.

import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { agentEnv } from '../../shared/agent-env.mjs';
import { CREDENTIALS_GUARDED, guardEnv, LFS_GUARDED, NO_TOKEN, preflightRemote, remotePaths, tearDownRemote, UNREACHABLE } from './git-remote.mjs';
import { withoutTheRuns } from './offline-launcher.mjs';
import { preflightOutside } from './offline-run.mjs';
import { passedEnv, preflightCredentials } from './passed-env.mjs';

/**
 * The environment that takes the person’s GitHub away from a run’s Postbox and its agents, or nothing when the scenario
 * says `- github: real`. gh treats a config folder that isn’t there yet as one with no login.
 * @param {{ github?: string, onHosts?: boolean }} scenario @param {string} dir  the run’s folder
 * @returns {Record<string, string>}
 */
export function noGithubEnv(scenario, dir) {
  if (scenario.github === 'real') return {};
  return {
    ...guardEnv(),
    GH_CONFIG_DIR: remotePaths(dir).ghConfig,
    GH_TOKEN: NO_TOKEN,
    GITHUB_TOKEN: '',
    GH_ENTERPRISE_TOKEN: NO_TOKEN,
    GITHUB_ENTERPRISE_TOKEN: '',
    // A terminal such as VS Code’s sets these, and git asks them for a password when no helper answers. Empty, git asks
    // nothing: an empty GIT_ASKPASS also stops git looking at core.askPass and SSH_ASKPASS.
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    // No ssh agent, so ssh and scp have none of its keys. Postbox’s own ssh to a host needs it, so a run with a host
    // keeps it, and its agents’ shells here lose it through the run’s env file (hostGuard). Those agents are on Claude Code.
    ...(scenario.onHosts ? { CLAUDE_ENV_FILE: remotePaths(dir).envFile } : { SSH_AUTH_SOCK: '' }),
  };
}

/**
 * Puts the guard on this process’s own environment, for a Postbox that starts in it (tools/harness/room.mjs).
 * @param {Record<string, string|undefined>} env @param {string} dir  the run’s folder
 */
export function guardHere(env, dir) {
  const passed = passedEnv({}, env);
  for (const name of Object.keys(env)) if (!(name in passed)) delete env[name];
  Object.assign(env, noGithubEnv({}, dir));
}

/** Writes the env file of a run with a host, which Claude Code reads in an agent’s shell here after its profile. @param {string} dir */
export const hostGuard = (dir) => writeFileSync(remotePaths(dir).envFile, "export SSH_AUTH_SOCK=''\n");

/**
 * Whether the guard holds in the person’s login shell, whose profile could undo it: throws when gh there hands out any
 * token but the run’s, git can still hand out a password, git isn’t refused https, or git lfs can reach a server past
 * the guard. The shell compares the token itself, so a real one is never printed or kept.
 * @param {Record<string, string|undefined>} env  what the run’s agents get @param {string} workspace
 */
function preflightNoGithub(env, workspace) {
  const stop = (what) => new Error(`${what}, so the run stops before any agent turn.`);
  // It runs in the workspace, where the agents’ git reads that repository’s config too, so a setting only it has counts
  // (#1125). The https probe alone runs from /, since the workspace’s own config could refuse https without the guard.
  const probe = `t=$(gh auth token 2>/dev/null); s=$?; if [ "$s" = 127 ] || [ "$t" = ${NO_TOKEN} ]; then echo gh-guarded; fi; t=; ${CREDENTIALS_GUARDED}; ${LFS_GUARDED}; (cd / && GIT_TERMINAL_PROMPT=0 git ls-remote ${UNREACHABLE} 2>&1)`;
  const out = spawnSync(env.SHELL || '/bin/sh', ['-lic', probe], { env, cwd: workspace, encoding: 'utf8', timeout: 20_000 }).stdout ?? '';
  // 127 is no gh at all. No line means another token, or a shell that never got that far.
  if (!/^gh-guarded$/m.test(out)) throw stop('gh in the agent’s shell can still reach a GitHub login');
  if (!/^credentials-guarded$/m.test(out)) throw stop('git in the agent’s shell can still hand out a password');
  if (!/transport 'https' not allowed/.test(out)) throw stop(`git in the agent’s shell isn’t refused an https remote (it said: ${out.trim().slice(-200)})`);
  if (!/^lfs-guarded$/m.test(out)) throw stop('git lfs in the agent’s shell can reach a server past the guard');
}

/**
 * Checks a run’s guards before Postbox starts, on what its agents get of the environment the runner gives Postbox
 * (agentEnv, shared/agent-env.mjs): what credentials it holds, then a `- seed: git-remote` run’s guard (its gh is a fake, which answers every
 * call), or every other run’s.
 * @param {{ seed: string|null, github?: string, outside?: string, onHosts?: boolean }} scenario @param {string} workspace
 * @param {string} dir @param {Record<string, string|undefined>} given  Postbox’s environment
 */
export function preflightRun(scenario, workspace, dir, given) {
  const passed = agentEnv(given);
  if (scenario.outside === 'none') preflightOutside(passed, workspace);
  // The launcher takes the run’s own settings out as well, so its agents’ shells have none for a profile to test.
  const env = scenario.outside === 'none' ? withoutTheRuns(passed) : passed;
  try {
    preflightCredentials(scenario, env, workspace);
    if (scenario.seed === 'git-remote') preflightRemote(workspace, dir, env);
    else if (scenario.github !== 'real') preflightNoGithub(env, workspace);
  } catch (e) {
    // The run’s stop doesn’t exist yet, so nothing else would remove the remote a git-remote run seeded. The preflight’s
    // reason is what stops the run: a teardown that fails too only adds that the remote is still there.
    try {
      tearDownRemote(dir, () => {});
    } catch (left) {
      throw new Error(`${e.message} The run’s remote couldn’t be removed either: ${left.message}`, { cause: e });
    }
    throw e;
  }
}
