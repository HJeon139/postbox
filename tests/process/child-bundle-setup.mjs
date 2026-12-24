// What the tests of a temporary agent’s folder on another computer share (#2592): a project with history and work not
// yet committed, a folder standing for the other computer, and a child sent there. Moved out of child-bundle.test.mjs.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundleSnapshot, cacheFor, haveIn, openFromBundle, projectKey, reserveBranch, settingsOf } from '../../server/remote/host/child-bundle.mjs';
import { takeSnapshot } from '../../server/remote/host/child-place.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { tempDir } from '../temp-dirs.mjs';

export const run = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
/** @type {import('../../server/remote/host/child-place.mjs').Git} */
export const git = (cwd, args, o) => runGit(cwd, args, { timeoutMs: 60_000, ...o });

/** A project with three commits, work not yet committed, and rules saved for its web folder; and another computer’s children. */
export function computers() {
  const root = tempDir('pbbundle-');
  const repo = join(root, 'here', 'app');
  mkdirSync(join(repo, 'web', '.claude'), { recursive: true });
  run(repo, 'init', '-q', '-b', 'main');
  for (const n of [1, 2, 3]) {
    writeFileSync(join(repo, 'web', 'a.txt'), `${n}\n`);
    run(repo, 'add', '-A');
    run(repo, 'commit', '-q', '-m', `commit ${n}`);
  }
  writeFileSync(join(repo, 'web', 'a.txt'), 'not committed\n');
  writeFileSync(join(repo, '.gitignore'), '.claude/settings.local.json\n');
  writeFileSync(join(repo, 'web', '.claude', 'settings.local.json'), '{"permissions":{"deny":["Bash(git push:*)"]}}');
  return { repo, folder: join(repo, 'web'), there: join(root, 'there', 'children'), root };
}

/** The parent’s snapshot, opened on the other computer as `name`. @param {ReturnType<typeof computers>} c @param {string} name @param {string} [dir]  its worktree’s folder, by default its name */
export async function sendChild(c, name, dir = name) {
  const snap = /** @type {NonNullable<Awaited<ReturnType<typeof takeSnapshot>>>} */ (await takeSnapshot(c.folder, git));
  const key = await projectKey(git, snap.repo, snap.base);
  const cache = await cacheFor(c.there, key, git);
  const out = join(c.root, `${name}.bundle`);
  await reserveBranch({ repo: snap.repo, branch: `postbox/${dir}`, base: snap.base, git });
  const made = await bundleSnapshot({ repo: snap.repo, name, base: snap.base, have: await haveIn(cache, git), out, git });
  const place = await openFromBundle({
    cache,
    bundle: made ? out : null,
    name,
    base: snap.base,
    prefix: snap.prefix,
    dir: join(c.there, dir),
    branch: `postbox/${dir}`,
    settings: await settingsOf(snap.repo, snap.prefix),
    repos: snap.repos,
    git,
  });
  return { snap, place, made, out, cache };
}
