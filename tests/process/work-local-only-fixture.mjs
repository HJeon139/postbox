// The shared setup of the real-git tests of which recorded commits Work flags as old work only on this computer
// (tests/process/work-local-only*.test.mjs, #718, #2823): a ledger that records each command’s commits, a repository with
// a bare origin, and Work’s flags read a few days later.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { Ledger } from '../../server/ledger.mjs';
import { Store } from '../../server/store.mjs';
import { workDetail } from '../../server/work-detail.mjs';

export const home = await mkdtemp(join(tmpdir(), 'pb-test-local-only-'));
after(() => rm(home, { recursive: true, force: true }));
await writeFile(join(home, 'gitconfig'), '[user]\n\tname = Agent\n\temail = agent@example.com\n[init]\n\tdefaultBranch = main\n');
process.env.GIT_CONFIG_GLOBAL = join(home, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
export const sh = (cwd, line) => execFileSync('/bin/sh', ['-c', line], { cwd, stdio: 'pipe', timeout: 10000 }).toString();
export const DAYS_3 = 3 * 24 * 60 * 60 * 1000;

/** A ledger whose agent runs each command in folder, or another it names, in one turn per folder, recording what it committed. */
export function ledgerAt(folder) {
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
    // The command’s own output, as the tool returns it: a push’s branch is read from what git printed.
    const r = spawnSync('/bin/sh', ['-c', line], { cwd: where, encoding: 'utf8', timeout: 10000 });
    if (r.status !== 0) throw new Error(`${line}: ${r.stderr}`);
    ledger.toolResult(turn, { id, text: '', vcsCwd: null, result: { stdout: r.stdout, stderr: r.stderr, interrupted: false } });
    await ledger.idle();
  };
  const end = async () => {
    for (const turn of turns.values()) await ledger.endTurn(turn, { status: 'done' });
    await ledger.idle();
  };
  return { store, ledger, run, end };
}

/** A repository with a bare origin that has main. */
export async function repository() {
  const dir = await mkdtemp(join(home, 'repo-'));
  sh(dir, 'git init -q --bare ../remote-$(basename $PWD).git && git init -q . && git remote add origin ../remote-$(basename $PWD).git');
  sh(dir, 'echo one > a.txt && git add a.txt && git commit -q -m Start && git push -q origin main');
  return dir;
}

/** The remote squash-merges branch into main and deletes it, and the repository at dir fetches with --prune. */
export function mergeAndDelete(dir, branch) {
  const merger = `${dir}-merger`;
  sh(dir, `git clone -q ../remote-$(basename $PWD).git ${merger}`);
  sh(merger, `git merge -q --squash origin/${branch} && git commit -qm Squash && git push -q origin main && git push -q origin --delete ${branch}`);
  sh(dir, 'git fetch -q --prune origin');
}

/** Work’s flag on each recorded commit, by its message, read three days on. */
export async function flagsOf(store, ledger) {
  const answer = await workDetail(store, 'th_dev', new URLSearchParams({ detail: 'vcs', limit: '50' }), () => ledger.gitState('th_dev'), Date.now() + DAYS_3);
  return Object.fromEntries(answer.pages.vcs.rows.filter((row) => row.kind === 'commit').map((row) => [row.message, row.localOnly]));
}
