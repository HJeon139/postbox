// This computer’s git, read as Postbox starts and when a host is added (#2689; remote-hosts.md, “Finding programs”):
// below GIT_FLOOR a temporary agent can’t move between here and a host, and older Apple command line tools install
// an older git (2.39.5, for one). Each host’s status carries it (host-status.mjs), so the Hosts tab says it before any start.

import { tmpdir } from 'node:os';
import { GIT_FLOOR, gitVersionIn, meetsGitFloor } from './host/bundle-checks.mjs';
import { runGit } from './host/git-run.mjs';

/**
 * What `git --version` says here: its version alone, or null when it didn’t run. Run outside any repository, with
 * runGit’s safeguards. @returns {Promise<{ version: string | null }>}
 */
export async function hereGitVersion() {
  const r = await runGit(tmpdir(), ['--version']);
  return { version: r.code === 0 ? gitVersionIn(r.stdout) : null };
}

/**
 * Why a temporary agent can’t move between this computer and another, with what to run in backticks, or null. Only the
 * version goes in it, never an error’s text, which can name a path and which every person on a hosted Postbox would see.
 * @param {{ version?: string | null }} git @param {NodeJS.Platform} [platform]
 * @returns {{ code: 'old-git-here', message: string } | null}
 */
export function hereGitProblem(git, platform = process.platform) {
  const floor = GIT_FLOOR.join('.');
  const version = gitVersionIn(git.version);
  const cant = `a temporary agent can move between this computer and another only with git ${floor} or newer`;
  const again = 'Postbox checks again when it starts or a host is added.';
  const mac = (/** @type {string} */ tools) => `${tools}, or install git with Homebrew: \`brew install git\`. ${again}`;
  if (!version) {
    const install = platform === 'darwin' ? mac('Install Apple’s command line tools: `xcode-select --install`') : `Install git ${floor} or newer. ${again}`;
    return { code: 'old-git-here', message: `git didn’t run on this computer, and ${cant}. ${install}` };
  }
  if (meetsGitFloor(version)) return null;
  const install = platform === 'darwin' ? mac('Update Apple’s command line tools in Software Update') : `Install git ${floor} or newer. ${again}`;
  return { code: 'old-git-here', message: `This computer’s git is ${version}; ${cant}. ${install}` };
}
