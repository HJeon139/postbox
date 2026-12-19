// #718: a commit whose folder git can’t read has an unknown push state, so the Work list never calls it old and only here.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeGit, REC, replayLedger } from './work-replay.mjs';

test('#718 a commit whose folder git can’t read is not pushed: unknown, so nothing calls it only here', async () => {
  const { ledger } = await replayLedger('ledger-edits', {
    files: { '/workspace/rec/notes.txt': 'alpha\nbeta\ngamma\n' },
    git: fakeGit([[/^\/workspace\/rec rev-parse --show-toplevel/, { stdout: '/workspace/rec\n' }], ...REC.slice(1)]),
  });
  ledger.add('th_1', {
    kind: 'commit',
    id: 'wk_gone',
    sha: 'e'.repeat(40),
    branch: 'x',
    cwd: '/gone/nowhere',
    handle: 'builder',
    at: 1,
    files: [],
    added: 0,
    deleted: 0,
  });
  const g = await ledger.gitState('th_1');
  assert.equal(g.commits.wk_gone.pushed, null);
});
