// #1709: a worktree’s .git file and its commondir are read as git reads them (server/remote/host/agy-git-dir.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gitPointer } from '../server/remote/host/agy-git-dir.mjs';

test('#1709 a .git file and a commondir are read as git reads them', () => {
  assert.equal(gitPointer('gitdir: /r/.git/worktrees/a\n', 'gitdir: '), '/r/.git/worktrees/a');
  assert.equal(gitPointer('gitdir: /r/.git/worktrees/a\r\n', 'gitdir: '), '/r/.git/worktrees/a');
  assert.equal(gitPointer('# note\ngitdir: /r/.git/worktrees/a\n', 'gitdir: '), null, 'gitdir: must start the file');
  assert.equal(gitPointer('gitdir:/r\n', 'gitdir: '), null);
  assert.equal(gitPointer(' ../..\n'), ' ../..', 'only trailing newlines go');
  assert.equal(gitPointer('\n'), null);
});
