// The workspace of a UAT room on this repository (tools/uat/repo-room.mjs), made with real git from a small clone.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { closedTo, seedRepo } from '../../tools/uat/repo-room.mjs';
import { tempDir } from '../temp-dirs.mjs';

const git = (cwd, ...args) => {
  const out = spawnSync('git', ['-C', cwd, '-c', 'user.name=A', '-c', 'user.email=a@example.com', ...args], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout.trim();
};

test('the workspace is origin’s main with no remote, and git sees neither the issue nor the packages', () => {
  const root = tempDir('pb-repo-root-');
  git(root, 'init', '-q', '-b', 'work');
  writeFileSync(join(root, 'a.txt'), 'main');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'on main');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  writeFileSync(join(root, 'a.txt'), 'the branch of whoever runs it');
  git(root, 'commit', '-qam', 'not on main');
  mkdirSync(join(root, 'node_modules', 'dep'), { recursive: true });
  writeFileSync(join(root, 'node_modules', 'dep', 'index.js'), '1');

  const workspace = join(tempDir('pb-repo-room-'), 'workspace');
  mkdirSync(workspace);
  git(workspace, 'init', '-q');
  seedRepo(workspace, 7, root, (number) => ({ number, title: 'Slow', body: 'It’s slow.', comments: [] }));

  assert.equal(readFileSync(join(workspace, 'a.txt'), 'utf8'), 'main');
  assert.equal(git(workspace, 'log', '--all', '--format=%s'), 'on main');
  assert.equal(git(workspace, 'branch', '--show-current'), 'main');
  assert.equal(git(workspace, 'remote'), '');
  assert.equal(git(workspace, 'status', '--porcelain'), '');
  assert.match(readFileSync(join(workspace, 'ISSUE.md'), 'utf8'), /^# #7 Slow/);
  assert.equal(readFileSync(join(workspace, 'node_modules', 'dep', 'index.js'), 'utf8'), '1');
});

/** A home with a main clone, a run’s checkout and two runs’ folders, and a shell in the room’s rules for the second run. */
function closedHome() {
  const home = realpathSync(tempDir('pb-repo-home-'));
  const main = join(home, 'postbox');
  const run = join(main, 'uat-runs', 'r1');
  const root = join(main, '.claude', 'worktrees', 'runner');
  for (const dir of ['.githooks', 'node_modules/dep', 'a-new-folder', 'uat-runs/r1', 'uat-runs/r0', '.claude/worktrees/runner/server'])
    mkdirSync(join(main, dir), { recursive: true });
  for (const dir of ['.claude/projects/p/memory', '.claude/shell-snapshots', '.codex/packages', '.gemini/antigravity-cli/bin'])
    mkdirSync(join(home, dir), { recursive: true });
  for (const file of ['.githooks/pre-commit', 'package.json', 'AGENTS.md', 'uat-runs/r0/fix.diff', '.claude/worktrees/runner/server/a.mjs'])
    writeFileSync(join(main, file), 'as it was');
  const rules = closedTo(run, ['claude-code', 'codex', 'antigravity-cli'], { root, home, list: `worktree ${main}\nworktree ${root}\n` });
  const sh = (cmd) =>
    spawnSync('/usr/bin/sandbox-exec', ['-p', `(version 1)(allow default)\n${rules}`, '/bin/sh', '-c', cmd], { encoding: 'utf8' }).status === 0;
  return { home, main, run, root, sh };
}
const MAC = { skip: process.platform !== 'darwin' && 'sandbox-exec is macOS’s' };

test('in the real sandbox, a room’s agents write nothing outside their run but a CLI’s sessions', MAC, () => {
  const { home, main, sh } = closedHome();
  const checkout = [
    '.githooks/pre-commit',
    '.githooks/new',
    'node_modules/dep/x.js',
    'package.json',
    'AGENTS.md',
    'a-new-folder/x',
    'x',
    'uat-runs/r0/x',
    '.claude/worktrees/runner/server/a.mjs',
  ];
  const own = [
    '.zshrc',
    '.gitconfig',
    '.ssh',
    '.npm',
    'Library',
    '.claude.json',
    '.claude/settings.json',
    '.claude/anything-new',
    '.claude/shell-snapshots/x.sh',
  ];
  const cli = [
    '.claude/projects/p/memory/a.md',
    '.claude/projects/p/s.jsonl',
    '.codex/config.toml',
    '.codex/packages/x',
    '.gemini/config',
    '.gemini/antigravity-cli/bin/x',
  ];
  for (const path of [...checkout.map((p) => join(main, p)), ...[...own, ...cli].map((p) => join(home, p))])
    assert.equal(sh(`echo changed > '${path}'`), false, path);
  assert.equal(readFileSync(join(main, '.githooks', 'pre-commit'), 'utf8'), 'as it was');
  const session = '.claude/projects/-x-postbox-uat-workspace-Ab1-workspace';
  for (const path of [
    `${session}/s.jsonl`,
    '.codex/state_5.sqlite-wal',
    '.codex/auth.json',
    '.codex/sessions/s.jsonl',
    '.gemini/antigravity-cli/conversations/c',
  ])
    assert.ok(sh(`mkdir -p "$(dirname '${home}/${path}')" && echo x > '${home}/${path}'`), `a CLI keeps ${path}`);
});

test('in the real sandbox, a room’s agents read no checkout or other run, and use their own run’s folder', MAC, () => {
  const { main, run, root, sh } = closedHome();
  for (const path of ['AGENTS.md', 'uat-runs/r0/fix.diff']) assert.equal(sh(`cat '${main}/${path}'`), false, path);
  assert.ok(sh(`cat '${root}/server/a.mjs'`), 'a CLI loads Postbox’s skills from the run’s checkout');
  assert.ok(sh(`cd '${run}' && echo x > notes && cat notes && realpath '${run}/notes'`));
});
