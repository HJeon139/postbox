// Reading git’s output a record at a time (server/remote/host/git-run.mjs, gitEach; #2592): a reader that throws fails
// the call it reads for, with git really run.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runGit } from '../../server/remote/host/git-run.mjs';

test('#2592 a reader of git’s output that throws on its last record fails the call, rather than the process', async () => {
  const each = (/** @type {string} */ r) => {
    if (r.startsWith('git version')) throw new Error('unreadable');
  };
  await assert.rejects(runGit(process.cwd(), ['--version'], { each }), /unreadable/);
});
