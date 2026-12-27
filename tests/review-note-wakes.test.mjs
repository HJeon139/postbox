import assert from 'node:assert/strict';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { branchFor } from '../server/adapters/agent-worktree.mjs';
import { commitTurnAndReport } from '../server/adapters/agent-worktree-commit.mjs';
import { room, SHA } from './review-note-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';
import { fakeGit } from './work-replay.mjs';

test('Antigravity’s end-of-turn commit counts only if the project branch moved', async () => {
  const root = await realpath(tempDir('note-worktree-'));
  const cwd = join(root, 'worktrees', 'p', 'agent');
  const admin = join(root, 'repo', 'worktrees', 'agent');
  await mkdir(cwd, { recursive: true });
  await mkdir(admin, { recursive: true });
  await writeFile(join(admin, 'gitdir'), join(cwd, '.git'));
  await writeFile(join(admin, 'index'), 'fake index');
  for (const moved of [false, true]) {
    let result;
    const f = room({ backend: 'antigravity-cli' });
    await f.finish(async (c) => {
      c.text('Ready to merge.');
      const git = fakeGit([
        [/--git-common-dir$/, { stdout: join(root, 'repo') }],
        [/--show-toplevel$/, { stdout: c.project.folder }],
        [/config --get core.worktree/, { code: 1 }],
        [/status --porcelain/, { stdout: '?? file\0' }],
        [/symbolic-ref/, { stdout: 'refs/heads/' + branchFor(c.persona, c.project) }],
        [/commit-tree/, { stdout: SHA }],
        [/update-ref/, { code: moved ? 0 : 1, stdout: '' }],
        [/.*/, { stdout: '' }],
      ]);
      result = await commitTurnAndReport(cwd, c, join(root, 'work'), { git, log: () => {} });
    });
    assert.equal(result, moved);
    assert.equal(f.asks.length, Number(moved));
    if (moved) assert.ok(f.adapter.calls[1].message.text.includes(SHA));
  }
});
