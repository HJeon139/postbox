// Pushed work that Work must not flag as old work only on this computer (#2823), where an entry records no repository:
// a room’s commits and pushes from before entries recorded one, and every entry from an agent on a host. Real git;
// each branch is pushed, then merged and deleted, so git finds its commits on no remote, and only the push says it left.

import assert from 'node:assert/strict';
import { realpath, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { gitWorktree, observeCommit } from '../../server/remote/host/git-observation.mjs';
import { flagsOf, home, ledgerAt, mergeAndDelete, repository, sh } from './work-local-only-fixture.mjs';

/** Make the recorded entries that which picks look as they were recorded before #2823: no repository. */
function forget(store, which) {
  const entries = store.state.work.th_dev.filter((e) => which(e) && 'repo' in e);
  assert.ok(entries.length, 'an entry to take the repository from');
  for (const e of entries) delete e.repo;
}

/** A repository with a subfolder, and its branch topic with one commit, Old, recorded before #2823. */
async function oldCommit() {
  const dir = await repository();
  sh(dir, 'mkdir sub && echo one > sub/a.txt && git add sub && git commit -qm Sub && git push -q origin main');
  const room = ledgerAt(dir);
  await room.run('git checkout -qb topic && echo old >> a.txt && git commit -qam Old');
  forget(room.store, (e) => e.kind === 'commit');
  return { dir, ...room };
}

/** Old’s flag and push state three days on, once topic is merged and deleted. */
async function oldAfterMerge({ dir, store, ledger, end }) {
  await end();
  mergeAndDelete(dir, 'topic');
  sh(dir, 'git checkout -q main && git branch -qD topic');
  const git = await ledger.gitState('th_dev');
  const old = store.state.work.th_dev.find((e) => e.kind === 'commit' && e.message === 'Old');
  return { flagged: (await flagsOf(store, ledger)).Old, pushed: git.commits[old.id].pushed };
}

test('#2823 a commit recorded before repositories were still counts as pushed when its branch is pushed later', async (t) => {
  /** @type {[string, (room: any) => Promise<void>][]} */
  const rows = [
    ['pushed from the same folder', (room) => room.run('git push origin topic')],
    ['pushed from a subfolder', (room) => room.run('git push origin topic', join(room.dir, 'sub'))],
    [
      'pushed from another worktree of the repository',
      async (room) => {
        await room.run(`git checkout -q main && git worktree add -q ${room.dir}-wt topic`);
        await room.run('git push origin topic', `${room.dir}-wt`);
        sh(room.dir, `git worktree remove ${room.dir}-wt`);
      },
    ],
    [
      'pushed from a subfolder, and the push recorded before #2823 too',
      async (room) => {
        await room.run('git push origin topic', join(room.dir, 'sub'));
        forget(room.store, (e) => e.kind === 'push');
      },
    ],
  ];
  for (const [why, push] of rows)
    await t.test(why, async () => {
      const room = await oldCommit();
      await push(room);
      assert.deepEqual(await oldAfterMerge(room), { flagged: false, pushed: false });
    });
});

test('#2823 a commit recorded before repositories were, amended and the new one pushed, takes no flag', async () => {
  const { store, ledger, run, end } = await oldCommit();
  await run('git commit -q --amend -m Amended && git push origin topic');
  await end();
  assert.deepEqual(await flagsOf(store, ledger), { Old: false, Amended: false });
});

/** Old on topic and its push, as a host’s stream records them: no repository, each command’s folder as the host wrote it. */
function recordFromHost(ledger, sha, commitIn, pushIn) {
  const host = { id: 'ho_1', name: 'host.example.com' };
  const base = { turnId: 'turn_dev_0', threadId: 'th_dev', sessionId: 'se_dev', handle: 'dev', host, branch: 'topic', at: Date.now() };
  ledger.add('th_dev', { ...base, kind: 'commit', id: 'wk_h', commandId: 'wc_1', sha, cwd: commitIn, message: 'Old', files: [] });
  ledger.add('th_dev', { ...base, kind: 'push', id: 'wp_h', commandId: 'wc_2', at: base.at + 60_000, remote: 'origin', refs: [], cwd: pushIn });
}

/** The host daemon’s observe (daemon-place.mjs), here: each commit’s checkout as git names it, then the commit there. */
function observeAsHost(ledger) {
  ledger.remoteCommits = async (list) => {
    const out = {};
    for (const c of list) {
      const worktree = await gitWorktree(ledger.git, c.cwd);
      const { pushed, left } = await observeCommit(ledger.git, worktree, c.sha);
      out[c.id] = { pushed, ...(left ? { left } : {}), worktree };
    }
    return out;
  };
}

test('#2823 a host’s commit counts as pushed when its branch is pushed later, from wherever in its checkout', async (t) => {
  for (const [why, commitIn, pushIn, link] of [
    ['committed at the root, pushed from a subfolder', '', 'sub', false],
    ['committed and pushed in a subfolder', 'sub', 'sub', false],
    ['both at the root, through a symlinked path', '', '', true],
    ['both at the root', '', '', false],
  ])
    await t.test(why, async () => {
      const dir = await realpath(await repository());
      sh(dir, 'mkdir sub && echo one > sub/a.txt && git add sub && git commit -qm Sub && git push -q origin main');
      sh(dir, 'git checkout -qb topic && echo old >> a.txt && git commit -qam Old && git push -q origin topic');
      const root = link ? join(home, `link-${dir.split('/').pop()}`) : dir;
      if (link) await symlink(dir, root);
      const { store, ledger, run, end } = ledgerAt(dir);
      await run('git status -s'); // the turn the host’s entries belong to
      await end();
      recordFromHost(ledger, sh(dir, 'git rev-parse HEAD').trim(), join(root, commitIn), join(root, pushIn));
      mergeAndDelete(dir, 'topic');
      sh(dir, 'git checkout -q main && git branch -qD topic');
      observeAsHost(ledger);
      assert.equal((await ledger.gitState('th_dev')).commits.wk_h.pushed, false);
      assert.deepEqual(await flagsOf(store, ledger), { Old: false });
    });
});

test('#2823 a commit that recorded its repository counts as pushed by a later push that recorded none, as one Postbox made', async () => {
  const dir = await repository();
  const room = { dir, ...ledgerAt(dir) };
  await room.run('git checkout -qb topic && echo old >> a.txt && git commit -qam Old');
  await room.run('git push origin topic');
  forget(room.store, (e) => e.kind === 'push');
  assert.deepEqual(await oldAfterMerge(room), { flagged: false, pushed: false });
});
