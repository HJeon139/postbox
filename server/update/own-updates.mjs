// Whether the Postbox that runs can offer updates, and its Updates when it can (designs/architecture/live-update.md, “Who
// doesn’t look” and “How it’s installed”).

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { runGit } from '../remote/host/git-run.mjs';
import { DATA_FORMAT } from '../store-format.mjs';
import { buildsFolder, LOCAL, unchanged } from './builds.mjs';
import { Updates } from './updates.mjs';
import { holdUpdates } from './updates-of.mjs';

const RELEASE_TAG = /^refs\/tags\/v\d+\.\d+\.\d+$/;
/** An address of this repository, by HTTPS or SSH, and not a fork’s: a fork’s main has the person’s own commits. */
const OURS = /(?:^|[/:])HJeon139\/postbox(?:\.git)?\/?$/i;

/**
 * Whether the copy at `root` is as a release left it: an installed package or an unpacked build, or a clone with no
 * changed files, at a release’s tag or on this repository’s main with no commits of its own. @param {string} root
 */
export async function asReleased(root) {
  if (!existsSync(join(root, '.git'))) return true;
  if (!(await unchanged(root))) return false;
  const git = async (/** @type {string[]} */ ...args) => {
    const { code, stdout } = await runGit(root, args, LOCAL);
    return code === 0 ? stdout.trim() : null;
  };
  const tags = (await git('for-each-ref', '--points-at=HEAD', '--format=%(refname)', 'refs/tags/v*')) ?? '';
  if (tags.split('\n').some((tag) => RELEASE_TAG.test(tag))) return true;
  if (!OURS.test((await git('config', 'remote.origin.url')) ?? '')) return false;
  return (await git('symbolic-ref', 'HEAD')) === 'refs/heads/main' && (await git('rev-list', '--count', 'refs/remotes/origin/main..HEAD')) === '0';
}

/**
 * The updates of a Postbox its starter runs, looking from now on. The demo offers none.
 * @param {{ app: { rt: any }, root: string, version: string, demo?: boolean, failed: import('./channel.mjs').Failed | null,
 *   startNext: (folder: string) => Promise<unknown>, bye: (last: () => unknown) => unknown }} o
 */
export function offerUpdates({ app, root, demo, ...o }) {
  if (demo) return;
  const updates = new Updates({ ...o, rt: app.rt, root, format: DATA_FORMAT, builds: buildsFolder(), may: () => asReleased(root) });
  holdUpdates(app.rt, updates);
  updates.watch();
}
