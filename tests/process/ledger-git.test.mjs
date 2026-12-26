// This test checks the work ledger’s commit tracking against real git (#156): it runs git commands in isolated temp
// repositories between `toolUse` and `toolResult` to verify behavior (`init`, `--amend`, `reset`, `rebase`, `pull`,
// configs) that `tests/fake-repo.mjs` can’t exercise.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Ledger } from '../../server/ledger.mjs';
import { Store } from '../../server/store.mjs';

const home = await mkdtemp(join(tmpdir(), 'pb-test-ledger-git-'));
after(() => rm(home, { recursive: true, force: true }));
// Git as a fresh install would be, whoever runs this: no hooks, signing or templates from the person’s own config.
await writeFile(
  join(home, 'gitconfig'),
  '[user]\n\tname = Agent\n\temail = agent@example.com\n[init]\n\tdefaultBranch = main\n[protocol "file"]\n\tallow = always\n',
);
process.env.GIT_CONFIG_GLOBAL = join(home, 'gitconfig');
process.env.GIT_CONFIG_NOSYSTEM = '1';
const sh = (cwd, line) => execFileSync('/bin/sh', ['-c', line], { cwd, stdio: 'pipe', timeout: 10000 }).toString();

/** A ledger with a conversation per name, each with one turn at work in folder. */
function ledgerAt(folder, names = ['dev']) {
  const store = new Store(null);
  const ledger = new Ledger({ store, home });
  const turns = {};
  for (const name of names) {
    store.emit('thread', { id: `th_${name}`, kind: 'thread', projectId: 'p1', members: [] });
    turns[name] = { id: `turn_${name}`, threadId: `th_${name}`, startedAt: Date.now() };
    ledger.startTurn(turns[name], { se: { id: `se_${name}`, handle: name }, folder, projectFolder: folder });
  }
  let n = 0;
  const start = async (who, line) => {
    const id = `tu_${++n}`;
    ledger.toolUse(turns[who], { id, name: 'Bash', input: { command: line } });
    await ledger.idle();
    return id;
  };
  const finishCmd = async (who, id, vcsCwd = null) => {
    ledger.toolResult(turns[who], { id, text: '', vcsCwd, result: { stdout: '', stderr: '', interrupted: false } });
    await ledger.idle();
  };
  /** A command that runs on its own: started, run, ended. */
  const run = async (line, who = 'dev') => {
    const id = await start(who, line);
    sh(folder, line);
    await finishCmd(who, id);
  };
  const end = async () => {
    for (const t of Object.values(turns)) await ledger.endTurn(t, { status: 'done' });
    await ledger.idle();
  };
  const of = (kind, who = 'dev') => (store.state.work?.[`th_${who}`] ?? []).filter((e) => e.kind === kind);
  return { ledger, run, start, finishCmd, end, of };
}

/** A test in a fresh folder of its own, under the temp home. */
const scene = (name, fn) =>
  test(name, async () => {
    await fn(await mkdtemp(join(home, 'repo-')));
  });
const repo = (dir) => sh(dir, 'git init -q . && echo one > a.txt && git add a.txt && git commit -q -m Start');
const commits = (of) => of('commit').map((c) => `${c.message}${c.left ? ' (left)' : ''}`);

scene('#156’s own case: `git init && add && commit`, then `add && commit`, in a folder that wasn’t a repository', async (dir) => {
  await writeFile(join(dir, 'README.md'), '# Converter\n');
  const { run, end, of } = ledgerAt(dir);
  await run('git init -q . && git add README.md && git commit -q -m First');
  await run('echo more >> README.md && git add README.md && git commit -q -m Second');
  await end();
  assert.deepEqual(commits(of), ['First', 'Second']);
});

scene('a sed across three files and a quiet commit in one command: the commit, with its three files', async (dir) => {
  sh(dir, 'git init -q . && for f in a b c; do echo km_to_mi > $f.py; done && git add . && git commit -q -m Start');
  const { run, end, of } = ledgerAt(dir);
  await run('sed -i.bak s/km_to_mi/kilometres_to_miles/ a.py b.py c.py && rm *.bak && git commit -qam Rename');
  await end();
  assert.deepEqual(commits(of), ['Rename']);
  assert.deepEqual(
    of('commit')[0].files.map((f) => `${f.path} +${f.added} −${f.deleted}`),
    ['a.py +1 −1', 'b.py +1 −1', 'c.py +1 −1'],
  );
  assert.deepEqual(of('file'), [], 'the files a command changes are #240’s');
});

scene('--amend: the amended commit is marked as left, and only the new one is added', async (dir) => {
  repo(dir);
  const { run, end, of } = ledgerAt(dir);
  await run('echo two > a.txt && git commit -qam Typo');
  await run('git commit -q --amend -m Fixed');
  await end();
  assert.deepEqual(commits(of), ['Typo (left)', 'Fixed']);
});

scene('reset --soft HEAD~2 && commit: the two squashed commits left, one new', async (dir) => {
  repo(dir);
  const { run, end, of } = ledgerAt(dir);
  await run('echo 1 >> a.txt && git commit -qam A && echo 2 >> a.txt && git commit -qam B');
  await run('git reset -q --soft HEAD~2 && git commit -qm AB');
  await end();
  assert.deepEqual(commits(of), ['A (left)', 'B (left)', 'AB']);
});

scene('reset --hard HEAD~1: the undone commit is marked as left', async (dir) => {
  repo(dir);
  const { run, end, of } = ledgerAt(dir);
  await run('echo 2 >> a.txt && git commit -qam Undone');
  await run('git reset -q --hard HEAD~1');
  await end();
  assert.deepEqual(commits(of), ['Undone (left)']);
});

scene('rebase onto main: the rebased commit once, and nothing of main’s', async (dir) => {
  repo(dir);
  sh(dir, 'git switch -q -c feature && echo f > f.txt && git add f.txt && git commit -qm F1');
  sh(dir, 'git switch -q main && echo m > m.txt && git add m.txt && git commit -qm M1 && git switch -q feature');
  const { run, end, of } = ledgerAt(dir);
  await run('git rebase -q main');
  await end();
  assert.deepEqual(commits(of), ['F1']);
});

scene('a pull’s commits aren’t the agent’s; a commit it pushes is', async (dir) => {
  const remote = join(dir, 'remote.git');
  const mine = join(dir, 'mine');
  const theirs = join(dir, 'theirs');
  sh(
    dir,
    `git init -q --bare remote.git && git clone -q remote.git theirs && cd theirs && echo one > a.txt && git add a.txt && git commit -qm Start && git push -q origin main`,
  );
  sh(dir, `git clone -q ${remote} mine`);
  sh(theirs, 'echo b > b.txt && git add b.txt && git commit -qm Theirs && git push -q origin main');
  const { run, end, of } = ledgerAt(mine);
  await run('git pull -q --ff-only');
  await run('echo two > a.txt && git commit -qam Mine && git push -q');
  await end();
  assert.deepEqual(commits(of), ['Mine']);
});

scene('commands overlapping from three conversations: the commit is in each one running when it was made, not in one started after', async (dir) => {
  repo(dir);
  const { start, finishCmd, end, of } = ledgerAt(dir, ['alice', 'bob', 'carol']);
  const test = await start('bob', 'npm test');
  const mine = await start('alice', 'git commit -qam ByAlice');
  sh(dir, 'echo two > a.txt && git commit -qam ByAlice');
  const lint = await start('carol', 'npm run lint');
  await finishCmd('alice', mine);
  await finishCmd('bob', test);
  await finishCmd('carol', lint);
  await end();
  assert.deepEqual(
    commits((k) => of(k, 'alice')),
    ['ByAlice'],
  );
  assert.deepEqual(
    commits((k) => of(k, 'bob')),
    ['ByAlice'],
    'Bob’s command was running',
  );
  assert.deepEqual(
    commits((k) => of(k, 'carol')),
    [],
    'Carol’s started after it',
  );
  assert.equal(of('commit', 'bob')[0].handle, 'bob');
});

scene('a folder Claude Code says it ran git in, left over from another repository, doesn’t move the comparison', async (dir) => {
  const here = join(dir, 'here');
  const there = join(dir, 'there');
  sh(dir, 'mkdir here there && cd here && git init -q . && echo a > a.txt && git add a.txt && git commit -qm Start');
  sh(there, 'git init -q . && echo b > b.txt && git add b.txt && git commit -qm There');
  const { start, finishCmd, end, of } = ledgerAt(here);
  const id = await start('dev', 'git commit -qam Here');
  sh(here, 'echo two > a.txt && git commit -qam Here');
  sh(there, 'echo two > b.txt && git commit -qam AlsoThere');
  await finishCmd('dev', id, there);
  await end();
  // git names the repository by its real path (/private/var on macOS), so only its last folder is compared.
  assert.deepEqual(
    of('commit').map((c) => [c.message, c.cwd.split('/').at(-1)]),
    [['Here', 'here']],
  );
});

scene('column.ui=always and invalid branch.sort still record the commit (#2115)', async (dir) => {
  repo(dir);
  sh(dir, 'git branch aa && git branch bb && git config column.ui always && git config branch.sort bogus');
  const { run, end, of } = ledgerAt(dir);
  await run('echo two > a.txt && git commit -qam Configs');
  await end();
  assert.deepEqual(commits(of), ['Configs']);
});

scene('a detached HEAD records its commit (#2115)', async (dir) => {
  repo(dir);
  sh(dir, 'git checkout -q --detach');
  const { ledger, run, end, of } = ledgerAt(dir);
  await run('echo two > a.txt && git commit -qam Detached');
  await end();
  assert.deepEqual(commits(of), ['Detached']);
  assert.deepEqual((await ledger.gitState('th_dev')).commits[of('commit')[0].id], { pushed: false, worktree: await realpath(dir) });
});

scene('commit observations use the linked worktree from a nested command folder', async (dir) => {
  repo(dir);
  sh(dir, 'git worktree add -qb task task && mkdir task/nested');
  const worktree = await realpath(join(dir, 'task'));
  const cwd = join(worktree, 'nested');
  const { ledger, of, run, end } = ledgerAt(cwd);
  await run('echo two >> ../a.txt && git commit -qam Change');
  await end();
  const [commit] = of('commit');
  assert.deepEqual((await ledger.gitState('th_dev')).commits[commit.id], { pushed: false, worktree });
});

scene('a commit whose recorded checkout is now inside another repository isn’t asked of that one', async (dir) => {
  repo(dir);
  sh(dir, 'mkdir inner && cd inner && git init -q . && echo one > b.txt && git add b.txt && git commit -q -m Inner');
  const inner = await realpath(join(dir, 'inner'));
  const { ledger, of, run, end } = ledgerAt(inner);
  await run('echo two >> b.txt && git commit -qam Change');
  await end();
  const [commit] = of('commit');
  assert.equal(commit.worktree, inner);
  // The outer repository holds the same commit, though no branch of it does.
  sh(dir, `git fetch -q inner ${commit.sha} && rm -rf inner/.git`);
  assert.deepEqual((await ledger.gitState('th_dev')).commits[commit.id], { pushed: null, worktree: inner });
});

scene('a commit seen pushed stays pushed once its branch on the remote is deleted, and isn’t asked about again', async (dir) => {
  repo(dir);
  const { ledger, of, run, end } = ledgerAt(dir);
  await run('echo two >> a.txt && git commit -qam Change');
  await end();
  sh(dir, 'git update-ref refs/remotes/origin/main HEAD');
  await ledger.gitState('th_dev');
  sh(dir, 'git update-ref -d refs/remotes/origin/main');
  let asked = 0;
  const git = ledger.git;
  ledger.git = (cwd, args, o) => {
    if (args.some((a) => a.startsWith('--contains'))) asked++;
    return git(cwd, args, o);
  };
  assert.equal((await ledger.gitState('th_dev')).commits[of('commit')[0].id].pushed, true);
  assert.equal(asked, 0);
});

scene('commit observations follow current refs and become unknown after the object is pruned', async (dir) => {
  repo(dir);
  const { ledger, of, run, end } = ledgerAt(dir);
  await run('echo two >> a.txt && git commit -qam Change');
  await end();
  const [commit] = of('commit');
  const worktree = await realpath(dir);
  const observe = async () => (await ledger.gitState('th_dev')).commits[commit.id];
  assert.deepEqual(await observe(), { pushed: false, worktree });
  sh(dir, 'git reset --hard HEAD~');
  assert.deepEqual(await observe(), { pushed: false, left: true, worktree });
  sh(dir, 'git reflog expire --expire=now --all && git prune --expire=now');
  assert.deepEqual(await observe(), { pushed: null, worktree });
});
