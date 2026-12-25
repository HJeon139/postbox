// This computer’s git, read as Postbox starts and when a host is added (#2689; remote-hosts.md, “Finding programs”):
// below GIT_FLOOR a temporary agent can’t move between here and a host, and the git Apple’s command line tools
// install is older. Each host’s status carries it (host-status.mjs), so the Hosts tab says it before any start.

import { tmpdir } from 'node:os';
import { versionIn } from '../../shared/cli-version.mjs';
import { cutText } from '../../shared/text-parts.mjs';
import { GIT_FLOOR, meetsGitFloor } from './host/bundle-checks.mjs';
import { runGit } from './host/git-run.mjs';

/**
 * What `git --version` says here: its version, or why it didn’t run. Run outside any repository, with runGit’s
 * safeguards. @returns {Promise<{ version?: string | null, error?: string }>}
 */
export async function hereGitVersion() {
  const r = await runGit(tmpdir(), ['--version']);
  return r.code === 0 ? { version: versionIn(r.stdout) } : { error: r.stderr.trim() || `git exited with ${r.code}` };
}

/**
 * Why work can’t move between this computer and another, with what to run, or null.
 * @param {{ version?: string | null, error?: string }} git @param {NodeJS.Platform} [platform]
 * @returns {{ code: 'old-git-here', message: string } | null}
 */
export function hereGitProblem(git, platform = process.platform) {
  const floor = GIT_FLOOR.join('.');
  const install =
    platform === 'darwin' ? `Install a newer git: “brew install git” with Homebrew, or the installer from git-scm.com.` : `Install git ${floor} or newer.`;
  const again = 'Postbox checks again when it starts or a host is added.';
  if (!git.version)
    return {
      code: 'old-git-here',
      message: `git didn’t run on this computer (${cutText(git.error ?? 'it printed no version', 200)}), so no work can move between it and another computer. ${install} ${again}`,
    };
  if (meetsGitFloor(git.version)) return null;
  return { code: 'old-git-here', message: `This computer’s git is ${git.version}; moving work to another computer needs ${floor}. ${install} ${again}` };
}
