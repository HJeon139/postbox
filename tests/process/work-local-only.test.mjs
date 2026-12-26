// Which recorded commits Work and read_worktrees flag as old work only on this computer (#718), against real git: the
// ledger records each command’s commits, git says where they stand, and the flags are read a few days later.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Ledger } from '../../server/ledger.mjs';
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

/** A ledger whose one turn runs each command in folder, recording what it committed. */
function ledgerAt(folder) {
  const store = new Store(null);
  const ledger = new Ledger({ store, home });
  store.emit('thread', { id: 'th_dev', kind: 'thread', projectId: 'p1', members: [] });
  const turn = { id: 'turn_dev', threadId: 'th_dev', startedAt: Date.now() };
  ledger.startTurn(turn, { se: { id: 'se_dev', handle: 'dev' }, folder, projectFolder: folder });
  let n = 0;
  const run = async (line) => {
    const id = `tu_${++n}`;
    ledger.toolUse(turn, { id, name: 'Bash', input: { command: line } });
    await ledger.idle();
    sh(folder, line);
    ledger.toolResult(turn, { id, text: '', vcsCwd: null, result: { stdout: '', stderr: '', interrupted: false } });
    await ledger.idle();
  };
  const end = async () => {
    await ledger.endTurn(turn, { status: 'done' });
    await ledger.idle();
  };
  return { store, ledger, run, end };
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
