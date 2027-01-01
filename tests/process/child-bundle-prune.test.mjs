// A cache’s clean-up on the other computer, and what a crash left in it (#2592; designs/architecture/child-sessions.md, “On another computer”, the
// third security rule): git’s gc there runs with no config but the cache’s own, as every command on what came back does.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cacheFor, KEEP, openFromBundle, projectKey } from '../../server/remote/host/child-bundle.mjs';
import { takeSnapshot } from '../../server/remote/host/child-place.mjs';
import { computers, git, run, sendChild } from './child-bundle-setup.mjs';

test('#2592 a cache’s clean-up runs with no config but the cache’s own', async () => {
  const c = computers();
  const { snap, cache } = await sendChild(c, 'th_1-first');
  // More snapshots than a cache keeps, older than the one a child works from, and none still used.
  for (let i = 0; i <= KEEP; i++) {
    const old = execFileSync('git', ['commit-tree', `${snap.base}^{tree}`, '-m', `old ${i}`], {
      cwd: cache,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.invalid',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.invalid',
        GIT_COMMITTER_DATE: `@${1_000_000 + i} +0000`,
      },
    }).trim();
    run(cache, 'update-ref', `refs/postbox/snapshots/${old}`, old);
  }
  /** @type {{ args: string[], foreign: boolean }[]} */
  const calls = [];
  /** @type {typeof git} */
  const spy = (cwd, args, o) => {
    calls.push({ args, foreign: Boolean(o?.foreign) });
    return git(cwd, args, o);
  };
  const o = { cache, bundle: null, name: 'n', base: snap.base, prefix: snap.prefix, dir: join(c.there, 'n'), branch: 'postbox/n', settings: [], repos: [] };
  await openFromBundle({ ...o, git: spy });
  const gc = calls.filter(({ args }) => args.includes('gc'));
  assert.equal(gc.length, 1, 'it cleaned up');
  assert.ok(gc[0].foreign, gc[0].args.join(' '));
});

test('#2592 a quarantine a crash left in a cache goes the next time a bundle comes into it', async () => {
  const c = computers();
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const cache = await cacheFor(c.there, await projectKey(git, snap.repo, snap.base), git);
  mkdirSync(join(cache, 'postbox-quarantine-left'));
  writeFileSync(join(cache, 'postbox-quarantine-left', 'pack'), 'x');
  await sendChild(c, 'th_1-a');
  assert.deepEqual(
    readdirSync(cache).filter((n) => n.startsWith('postbox-quarantine-')),
    [],
  );
});
