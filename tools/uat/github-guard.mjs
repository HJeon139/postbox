// What keeps a UAT run’s agents from changing the person’s real GitHub. A run’s agents read real conversations and do
// what they ask, and their shells inherit Postbox’s environment, so without this they have the person’s `gh` login and
// git credentials. `--file no` stops only the runner’s filing, and `- gh: none` only Postbox’s own File issue.
// Every run gets, unless its scenario says `- github: real`:
// - gh with no login: GH_CONFIG_DIR is a folder of the run’s, where nothing has signed in, and GH_TOKEN is a token GitHub
//   refuses (NO_TOKEN), which gh prefers over the keychain. A variable survives the agent’s login shell, which a wrapper
//   first on PATH doesn’t: a Mac profile puts Homebrew’s gh back first;
// - git refused every remote that isn’t a local path (guardEnv), whatever repository it runs in, so a real clone reached
//   by its absolute path is refused too. Local paths stay allowed, so a local bare repository still takes a push. git
//   lfs doesn’t read that, so the guard points its server at a local path that isn’t there (LFS_OFF, #1125);
// - git with no credential helper and no askpass: the guard empties the helper list the person’s config built, and
//   blanks GIT_ASKPASS, SSH_ASKPASS and core.askPass, which a terminal such as VS Code’s sets. So `git credential fill`
//   hands out nothing, the keychain’s included.
// The runner’s own reading and filing (open-issues.mjs, review.mjs) run in the runner’s environment, not this one, so
// they keep the person’s login. A `- seed: git-remote` run gets this and more, from gitRemoteEnv.
// What’s left, so no one reads this as containment: the guard is environment, so an agent set on reaching GitHub can
// unset it (`env -u GH_TOKEN gh auth token`, `GIT_ALLOW_PROTOCOL=https git push …`), or skip gh and git: on a Mac,
// `security find-generic-password` reads the keychain directly, and no git or gh setting covers that. And it reaches
// only the agents on this computer: one on a `--host` machine has that machine’s gh and git. Postbox’s own push on
// request (server/push-on-request.mjs) sets its own git and gh config: its credential helper, `gh auth git-credential`,
// still reads the keychain’s token, in a run that isn’t a git-remote one, whose project has a repository set.

import { spawnSync } from 'node:child_process';
import { CREDENTIALS_GUARDED, guardEnv, LFS_GUARDED, NO_TOKEN, preflightRemote, remotePaths, tearDownRemote, UNREACHABLE } from './git-remote.mjs';
import { preflightOutside } from './offline-run.mjs';

/**
 * The environment that takes the person’s GitHub away from a run’s Postbox and its agents, or nothing when the scenario
 * says `- github: real`. gh treats a config folder that isn’t there yet as one with no login.
 * @param {{ github?: string }} scenario @param {string} dir  the run’s folder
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
  };
}

/**
 * Whether the guard holds in a shell like the agent’s, the person’s login shell, whose profile could undo it. Throws, so
 * the run stops, when gh there hands out any token but the run’s, or git isn’t refused https. The shell compares the
 * token itself, so a real one is never printed or kept, and asking for it doesn’t touch the network. It runs in the
 * workspace, where the agents’ git reads that repository’s config too, so a setting only it has counts (#1125); the
 * https probe goes from outside any repository, since a workspace’s own config could refuse https without the guard.
 * @param {Record<string, string|undefined>} env  the run’s environment @param {string} workspace
 */
function preflightNoGithub(env, workspace) {
  const stop = (what) => new Error(`${what}, so the run stops before any agent turn.`);
  const probe = `t=$(gh auth token 2>/dev/null); s=$?; if [ "$s" = 127 ] || [ "$t" = ${NO_TOKEN} ]; then echo gh-guarded; fi; t=; ${CREDENTIALS_GUARDED}; ${LFS_GUARDED}; (cd / && GIT_TERMINAL_PROMPT=0 git ls-remote ${UNREACHABLE} 2>&1)`;
  const out = spawnSync(env.SHELL || '/bin/sh', ['-lic', probe], { env, cwd: workspace, encoding: 'utf8', timeout: 20_000 }).stdout ?? '';
  // 127 is no gh at all. No line means another token, or a shell that never got that far.
  if (!/^gh-guarded$/m.test(out)) throw stop('gh in the agent’s shell can still reach a GitHub login');
  if (!/^credentials-guarded$/m.test(out)) throw stop('git in the agent’s shell can still hand out a password');
  if (!/transport 'https' not allowed/.test(out)) throw stop(`git in the agent’s shell isn’t refused an https remote (it said: ${out.trim().slice(-200)})`);
  if (!/^lfs-guarded$/m.test(out)) throw stop('git lfs in the agent’s shell can reach a server past the guard');
}

/**
 * Checks a run’s guards before Postbox starts, on env, the environment the runner gives Postbox, which the agents
 * inherit: a `- seed: git-remote` run’s (its gh is a fake, which answers every call), or every other run’s.
 * @param {{ seed: string|null, github?: string }} scenario @param {string} workspace @param {string} dir
 * @param {Record<string, string|undefined>} env
 */
export function preflightRun(scenario, workspace, dir, env) {
  if (scenario.outside === 'none') preflightOutside(env, workspace);
  if (scenario.seed === 'git-remote') {
    try {
      preflightRemote(workspace, dir, env);
    } catch (e) {
      // The run’s stop doesn’t exist yet, so nothing else would remove the remote this run seeded. The preflight’s reason
      // is what stops the run: a teardown that fails too only adds that the remote is still there.
      try {
        tearDownRemote(dir, () => {});
      } catch (left) {
        throw new Error(`${e.message} The run’s remote couldn’t be removed either: ${left.message}`, { cause: e });
      }
      throw e;
    }
  } else if (scenario.github !== 'real') preflightNoGithub(env, workspace);
}
