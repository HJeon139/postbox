// Which recorded commits Work and read_worktrees flag as old work only on this computer (#718), against real git: the
// ledger records each command’s commits, git says where they stand, and the flags are read a few days later.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, test } from 'node:test';
import { Ledger } from '../../server/ledger.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { Store } from '../../server/store.mjs';
import { workDetail } from '../../server/work-detail.mjs';
import { recordedBranches } from '../../shared/work-local-only.mjs';

const home = await mkdtemp(join(tmpdir(), 'pb-test-local-only-'));
after(() => rm(home, { recursive: true, force: true }));
await writeFile(join(home, 'gitconfig'), '[user]\n\tname = Agent\n\temail = agent@example.com\n[init]\n\tdefaultBranch = main\n');
process.env.GIT_CONFIG_GLOBAL = join(home, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
const sh = (cwd, line) => execFileSync('/bin/sh', ['-c', line], { cwd, stdio: 'pipe', timeout: 10000 }).toString();
const DAYS_3 = 3 * 24 * 60 * 60 * 1000;

/** A ledger whose agent runs each command in folder, or another it names, in one turn per folder, recording what it committed. */
function ledgerAt(folder) {
  const store = new Store(null);
  const ledger = new Ledger({ store, home });
  store.emit('thread', { id: 'th_dev', kind: 'thread', projectId: 'p1', members: [] });
  /** @type {Map<string, any>} */ const turns = new Map();
  const turnIn = (where) => {
    if (!turns.has(where)) {
      const turn = { id: `turn_dev_${turns.size}`, threadId: 'th_dev', startedAt: Date.now() };
      ledger.startTurn(turn, { se: { id: 'se_dev', handle: 'dev' }, folder: where, projectFolder: where });
      turns.set(where, turn);
    }
    return turns.get(where);
  };
  let n = 0;
  const run = async (line, where = folder) => {
    const id = `tu_${++n}`;
    const turn = turnIn(where);
    ledger.toolUse(turn, { id, name: 'Bash', input: { command: line } });
    await ledger.idle();
    sh(where, line);
    ledger.toolResult(turn, { id, text: '', vcsCwd: null, result: { stdout: '', stderr: '', interrupted: false } });
    await ledger.idle();
  };
  const end = async () => {
    for (const turn of turns.values()) await ledger.endTurn(turn, { status: 'done' });
    await ledger.idle();
  };
  return { store, ledger, run, end };
}

/** A repository with a bare origin that has main. */
async function repository() {
  const dir = await mkdtemp(join(home, 'repo-'));
  sh(dir, 'git init -q --bare ../remote-$(basename $PWD).git && git init -q . && git remote add origin ../remote-$(basename $PWD).git');
  sh(dir, 'echo one > a.txt && git add a.txt && git commit -q -m Start && git push -q origin main');
  return dir;
}

/** Work’s flag on each recorded commit, by its message, read three days on. */
async function flagsOf(store, ledger) {
  const answer = await workDetail(store, 'th_dev', new URLSearchParams({ detail: 'vcs', limit: '50' }), () => ledger.gitState('th_dev'), Date.now() + DAYS_3);
  return Object.fromEntries(answer.pages.vcs.rows.filter((row) => row.kind === 'commit').map((row) => [row.message, row.localOnly]));
}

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
