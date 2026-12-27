// Which recorded commits Work and read_worktrees flag as old work only on this computer (#718), against real git: the
// ledger records each command’s commits, git says where they stand, and the flags are read a few days later.

import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { Ledger } from '../../server/ledger.mjs';
import { observeCommit } from '../../server/remote/host/git-observation.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { Store } from '../../server/store.mjs';
import { workDetail } from '../../server/work-detail.mjs';
import { recordedBranches } from '../../shared/work-local-only.mjs';
import { DAYS_3, flagsOf, home, ledgerAt, repository, sh } from './work-local-only-fixture.mjs';

test('#718 old unpushed work stays flagged once it leaves its branch, unless a newer commit took its place', async () => {
  const dir = await mkdtemp(join(home, 'repo-'));
  sh(dir, 'git init -q --bare ../remote-$(basename $PWD).git && git init -q . && git remote add origin ../remote-$(basename $PWD).git');
  sh(dir, 'echo one > a.txt && git add a.txt && git commit -q -m Start && git push -q origin main');
  const { store, ledger, run, end } = ledgerAt(dir);
  await run('git checkout -qb gone && echo gone >> a.txt && git commit -qam Gone');
  await run('git checkout -q main && git branch -qD gone');
  await run('git checkout -q --detach && echo detached >> a.txt && git commit -qam Detached');
  await run('git checkout -q main');
  await run('git checkout -qb tagged && echo tagged >> a.txt && git commit -qam Tagged && git tag keep');
  await run('git checkout -q main && git branch -qD tagged');
  await run('git checkout -qb topic && echo two >> a.txt && git commit -qam Two');
  await run('git commit -q --amend -m "Two again"');
  await run('git checkout -q main && echo pushed >> a.txt && git commit -qam Pushed && git push -q origin main');
  await end();
  const later = Date.now() + DAYS_3;
  const answer = await workDetail(store, 'th_dev', new URLSearchParams({ detail: 'vcs', limit: '50' }), () => ledger.gitState('th_dev'), later);
  const flags = Object.fromEntries(answer.pages.vcs.rows.filter((row) => row.kind === 'commit').map((row) => [row.message, row.localOnly]));
  assert.deepEqual(flags, { Gone: true, Detached: true, Tagged: true, Two: false, 'Two again': true, Pushed: false });
  const entries = store.state.work.th_dev;
  const counted = recordedBranches(entries, await ledger.gitState('th_dev'), later).reduce((sum, row) => sum + row.oldLocalOnly, 0);
  assert.equal(counted, 4, 'read_worktrees counts the same four');
});

test('#718 a later detached commit never takes an earlier detached one’s place, though both have no branch name', async () => {
  const dir = await mkdtemp(join(home, 'repo-'));
  sh(dir, 'git init -q --bare ../remote-$(basename $PWD).git && git init -q . && git remote add origin ../remote-$(basename $PWD).git');
  sh(dir, 'echo one > a.txt && git add a.txt && git commit -q -m Start && git push -q origin main');
  const { store, ledger, run, end } = ledgerAt(dir);
  await run('git checkout -q --detach && echo x >> a.txt && git commit -qam X');
  await run('git checkout -q main');
  await run('git checkout -q --detach && echo y >> b.txt && git add b.txt && git commit -qm Y');
  await run('git checkout -qb keepy && git checkout -q main');
  await end();
  const later = Date.now() + DAYS_3;
  const answer = await workDetail(store, 'th_dev', new URLSearchParams({ detail: 'vcs', limit: '50' }), () => ledger.gitState('th_dev'), later);
  const flags = Object.fromEntries(answer.pages.vcs.rows.filter((row) => row.kind === 'commit').map((row) => [row.message, row.localOnly]));
  assert.deepEqual(flags, { X: true, Y: true }, 'X is on no branch, and Y on keepy is other work, not X rewritten');
  const counted = recordedBranches(store.state.work.th_dev, await ledger.gitState('th_dev'), later).reduce((sum, row) => sum + row.oldLocalOnly, 0);
  assert.equal(counted, 2, 'read_worktrees counts both');
});

test('#2823 a same-named branch in another clone never takes an old unpushed commit’s place, nor does its push', async () => {
  const dir = await repository();
  const clone = `${dir}-clone`;
  sh(dir, `git clone -q ../remote-$(basename $PWD).git ${clone}`);
  const { store, ledger, run, end } = ledgerAt(dir);
  await run('git checkout -qb topic && echo old >> a.txt && git commit -qam Old');
  await run('git checkout -q main && git branch -qD topic');
  await run('git checkout -qb topic && echo new >> a.txt && git commit -qam New && git push -q origin topic', clone);
  await run('git checkout -qb other && echo amended >> a.txt && git commit -qam Two');
  await run('git commit -q --amend -m "Two again"');
  await end();
  assert.deepEqual(await flagsOf(store, ledger), { Old: true, New: false, Two: false, 'Two again': true }, 'Old is still the only copy of its work');
});

test('#2823 worktrees of one repository share their branches, so a newer commit on one in another worktree takes the old one’s place', async () => {
  const dir = await repository();
  const { store, ledger, run, end } = ledgerAt(dir);
  await run('git checkout -qb topic && echo old >> a.txt && git commit -qam Old');
  await run('git checkout -q main');
  await run(`git worktree add -q ${dir}-wt topic`);
  await run('git commit -q --amend -m Rewritten', `${dir}-wt`);
  await end();
  assert.deepEqual(await flagsOf(store, ledger), { Old: false, Rewritten: true });
});

test('#2823 a removed worktree’s commits are read in its repository, so its unpushed branch stays flagged', async () => {
  const dir = await repository();
  const wt = `${dir}-wt`;
  const { store, ledger, run, end } = ledgerAt(dir);
  await run(`git worktree add -q -b kept ${wt} main && git worktree add -q -b dropped ${wt}-2 main && git worktree add -q -b sent ${wt}-3 main`);
  await run('echo kept >> a.txt && git commit -qam Kept', wt);
  await run('echo dropped >> a.txt && git commit -qam Dropped', `${wt}-2`);
  await run('echo sent >> a.txt && git commit -qam Sent && git push -q origin sent', `${wt}-3`);
  await run(`git worktree remove ${wt} && git worktree remove ${wt}-2 && git branch -qD dropped && git worktree remove ${wt}-3`);
  await end();
  assert.deepEqual(await flagsOf(store, ledger), { Kept: true, Dropped: true, Sent: false });
  const git = await ledger.gitState('th_dev');
  const byMessage = Object.fromEntries(store.state.work.th_dev.filter((e) => e.kind === 'commit').map((e) => [e.message, git.commits[e.id]]));
  assert.equal(byMessage.Kept.pushed, false);
  assert.ok(byMessage.Kept.worktree.endsWith(`${basename(dir)}-wt`), 'its worktree is still the one it was made in');
  assert.equal(byMessage.Sent.pushed, true);
});

test('#2823 a removed worktree’s commit is read in its repository, though a new repository took the worktree’s path', async () => {
  const dir = await repository();
  const wt = `${dir}-wt`;
  const { store, ledger, run, end } = ledgerAt(dir);
  await run(`git worktree add -q -b kept ${wt} main`);
  await run('echo kept >> a.txt && git commit -qam Kept', wt);
  await run(`git worktree remove ${wt}`);
  await end();
  sh(dir, `git init -q ${wt} && cd ${wt} && echo x > x && git add x && git commit -qm Other`);
  const git = await ledger.gitState('th_dev');
  const kept = store.state.work.th_dev.find((e) => e.kind === 'commit' && e.message === 'Kept');
  assert.equal(git.commits[kept.id].pushed, false, 'the repository still holds its branch, kept, which is on no remote');
  assert.deepEqual(await flagsOf(store, ledger), { Kept: true });
});

test('#2852 a left commit whose parent was pruned reads as unknown, not pushed, and the others in its read keep their state', async () => {
  const dir = await repository();
  const { store, ledger, run, end } = ledgerAt(dir);
  await run('git checkout -q --detach && echo p >> a.txt && git commit -qam Parent && echo x >> a.txt && git commit -qam Left');
  await run('git checkout -q main && git checkout -qb topic && echo t >> a.txt && git commit -qam Topic');
  await run('git checkout -q main && echo s >> a.txt && git commit -qam Sent && git push -q origin main');
  await end();
  const commits = store.state.work.th_dev.filter((e) => e.kind === 'commit');
  // The parent goes as a prune takes it, while the left commit’s own object stays.
  const parent = commits.find((e) => e.message === 'Parent').sha;
  sh(dir, `rm .git/objects/${parent.slice(0, 2)}/${parent.slice(2)}`);
  const git = await ledger.gitState('th_dev');
  const states = Object.fromEntries(commits.map((e) => [e.message, git.commits[e.id]]));
  assert.deepEqual(Object.fromEntries(Object.entries(states).map(([k, s]) => [k, s.pushed])), { Parent: null, Left: null, Topic: false, Sent: true });
  assert.equal(states.Left.left, undefined, 'git can’t say whether a branch holds it');
  const left = commits.find((e) => e.message === 'Left').sha;
  assert.deepEqual(await observeCommit(runGit, dir, left), { pushed: null, worktree: dir }, 'asked alone, as a host asks');
  assert.deepEqual(await flagsOf(store, ledger), { Parent: false, Left: false, Topic: true, Sent: false });
});

test('#2852 a SHA-256 commit on no remote reads unpushed through the ledger, and by the 40 characters a host records', async () => {
  const dir = await mkdtemp(join(home, 'repo-'));
  sh(dir, 'git init -q --object-format=sha256 . && git config core.abbrev 40');
  const { store, ledger, run, end } = ledgerAt(dir);
  await run('git commit --allow-empty -m OnlyHere');
  await end();
  const commit = store.state.work.th_dev.find((e) => e.kind === 'commit');
  assert.equal((await ledger.gitState('th_dev')).commits[commit.id].pushed, false);
  // A host records the ID git commit printed: with core.abbrev 40, 40 of its 64 characters.
  const printed = sh(dir, 'git commit --allow-empty -m Printed').match(/ ([0-9a-f]{40})\]/)[1];
  assert.deepEqual(await observeCommit(runGit, dir, printed), { pushed: false, worktree: dir });
});

test('#2823 Work’s first read asks git a few times for a checkout, not once a recorded commit', async () => {
  const dir = await repository();
  sh(dir, 'c=$(git rev-parse HEAD); for i in $(seq 40); do c=$(git commit-tree HEAD^{tree} -p $c -m "c$i"); done; git update-ref refs/heads/main $c');
  sh(dir, 'git push -q origin HEAD~20:refs/heads/main');
  const store = new Store(null);
  let calls = 0;
  const counted = (...a) => {
    calls++;
    return runGit(...a);
  };
  const ledger = new Ledger({ store, home, git: counted });
  store.emit('thread', { id: 'th_dev', kind: 'thread', projectId: 'p1', members: [] });
  for (const [i, sha] of sh(dir, 'git rev-list --max-count=40 main').trim().split('\n').entries())
    ledger.add('th_dev', {
      kind: 'commit',
      id: `wk_${i}`,
      turnId: 't',
      threadId: 'th_dev',
      handle: 'dev',
      at: 1,
      sha,
      branch: 'main',
      cwd: dir,
      message: `c${i}`,
      files: [],
    });
  const git = await ledger.gitState('th_dev');
  const states = Object.values(git.commits);
  assert.deepEqual([states.filter((s) => s.pushed === true).length, states.filter((s) => s.pushed === false).length], [20, 20]);
  assert.ok(calls < 10, `${calls} git commands for 40 commits`);
});

test('#2823 commits whose repository is gone, or no longer has them, are read with a few git commands, and stay unknown', async () => {
  const dir = await repository();
  for (const repo of [join(home, 'gone', '.git'), join(dir, '.git')]) {
    const store = new Store(null);
    let calls = 0;
    const counted = (...a) => {
      calls++;
      return runGit(...a);
    };
    const ledger = new Ledger({ store, home, git: counted });
    store.emit('thread', { id: 'th_dev', kind: 'thread', projectId: 'p1', members: [] });
    const worktree = join(home, 'removed');
    for (let i = 0; i < 40; i++) {
      const sha = i.toString(16).padStart(40, 'a');
      ledger.add('th_dev', {
        kind: 'commit',
        id: `wk_${i}`,
        turnId: 't',
        threadId: 'th_dev',
        handle: 'dev',
        at: 1,
        sha,
        branch: 'b',
        worktree,
        repo,
        files: [],
      });
    }
    const states = Object.values((await ledger.gitState('th_dev')).commits);
    assert.equal(states.filter((s) => s.pushed === null).length, 40);
    assert.ok(calls < 10, `${calls} git commands for 40 commits`);
  }
});
