// #2194: edge paths in shared/work-overview-index.mjs and server/work-overview.mjs:
// out-of-order entries before their turn, changes whose file arrives later, un-ingested edit patches,
// selected turns outside the newest page, rebuilt index on a shorter array, and the second ledger read after git.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { workOverview } from '../server/work-overview.mjs';
import { summarize } from '../shared/work.mjs';
import { LASTING_KINDS, TRIED_KINDS } from '../shared/work-index.mjs';

function makeStore() {
  const store = new Store(null);
  store.emit('project', { id: 'pr_1', name: 'P' });
  store.emit('thread', { id: 'th_1', projectId: 'pr_1', title: 'T' });
  return store;
}

test('#2194: overviewIndex handles entries before their turn, late files, and un-ingested edit patches', async () => {
  const store = makeStore();
  const git = async () => ({ files: {} });

  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'wc_early', kind: 'command', turnId: 'tu_late', handle: 'dev', state: 'failed', command: 'test', at: 10 },
  });
  store.emit('work.add', { convId: 'th_1', entry: { id: 'tu_chg', kind: 'turn', handle: 'dev', startedAt: 20, ms: 50, toolCalls: 1 } });
  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'wch_late', kind: 'change', turnId: 'tu_chg', fileId: 'wf_late', handle: 'dev', added: 5, deleted: 0, at: 21 },
  });
  const beforeLate = await workOverview(store, 'th_1', new URLSearchParams(), git);
  assert.equal(beforeLate.lines.length, 0);

  store.emit('work.add', { convId: 'th_1', entry: { id: 'tu_late', kind: 'turn', handle: 'dev', startedAt: 30, ms: 40, toolCalls: 1 } });
  store.emit('work.add', {
    convId: 'th_1',
    entry: {
      id: 'wf_late',
      kind: 'file',
      rel: 'late.mjs',
      added: 5,
      deleted: 0,
      lastHandle: 'dev',
      lastAt: 21,
      before: { exists: false },
      after: { exists: true, sha256: 'a' },
    },
  });
  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'we_unseen', kind: 'edit', turnId: 'tu_missing', handle: 'dev', host: { id: 'h1', name: 'gpu' }, path: 'x.mjs', at: 31 },
  });
  store.emit('work.patch', { convId: 'th_1', id: 'we_unseen', patch: { at: 99 } });
  const ov = await workOverview(store, 'th_1', new URLSearchParams(), git);
  const s = summarize(store.state.work.th_1, { git: await git() });
  assert.deepEqual(
    ov.lines.map((l) => l.t.id),
    ['tu_late', 'tu_chg'],
  );
  assert.equal(ov.failedCount, 1);
  // An edit whose turn hasn’t arrived is un-ingested: patching it must not leak it into hostFiles/edits.
  assert.equal(ov.editCount, 0);
  assert.equal(s.edits.length, 0);
  assert.deepEqual(ov.effort, s.effort);
});

test('#2194: workOverview includes a selected older turn, rebuilds on a shorter list, and re-reads after git', async () => {
  const store = makeStore();
  const git = async () => ({ files: {} });
  for (let i = 0; i < 10; i++) {
    store.emit('work.add', { convId: 'th_1', entry: { id: `tu_p${i}`, kind: 'turn', handle: 'dev', startedAt: 100 + i, ms: 10, toolCalls: 1 } });
    store.emit('work.add', {
      convId: 'th_1',
      entry: { id: `wc_p${i}`, kind: 'command', turnId: `tu_p${i}`, handle: 'dev', state: 'done', command: 'ok', at: 100 + i },
    });
  }
  const withSelected = await workOverview(store, 'th_1', new URLSearchParams('turn=tu_p0'), git);
  assert.equal(withSelected.lines.length, 9);
  assert.equal(withSelected.lines.at(-1).t.id, 'tu_p0');

  // Rebuilds cleanly when the underlying array shrinks (ix.seen > entries.length).
  store.state.work.th_1.length = 0;
  store.emit('work.add', { convId: 'th_1', entry: { id: 'tu_fresh', kind: 'turn', handle: 'dev', startedAt: 500, ms: 10, toolCalls: 1 } });
  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'wc_fresh', kind: 'command', turnId: 'tu_fresh', handle: 'dev', state: 'done', command: 'ok', at: 500 },
  });
  const shrunk = await workOverview(store, 'th_1', new URLSearchParams(), git);
  assert.equal(shrunk.turnCount, 1);

  // Second ledger read after getGit resolves picks up a replacement array (e.g. turn.archive during git).
  const replacement = [
    { id: 'tu_after_git', kind: 'turn', handle: 'dev', startedAt: 600, ms: 20, toolCalls: 1 },
    { id: 'wc_after_git', kind: 'command', turnId: 'tu_after_git', handle: 'dev', state: 'done', command: 'ok', at: 600 },
  ];
  const swappingGit = async () => {
    store.state.work.th_1 = replacement;
    return { files: {} };
  };
  const afterGit = await workOverview(store, 'th_1', new URLSearchParams(), swappingGit);
  assert.deepEqual(
    afterGit.lines.map((l) => l.t.id),
    ['tu_after_git'],
  );
});

test('#2194: summarize() maps every kind in LASTING_KINDS and TRIED_KINDS', () => {
  for (const kind of LASTING_KINDS) {
    const entries = [
      { id: 'tu_1', kind: 'turn', handle: 'dev', startedAt: 1, ms: 10, toolCalls: 1 },
      { id: 'wc_1', kind: 'command', turnId: 'tu_1', handle: 'dev', state: 'done', command: 'echo ok', at: 2 },
      { id: `e_${kind}`, kind, turnId: 'tu_1', handle: 'dev', at: 3 },
    ];
    const s = summarize(entries);
    assert.equal(s.idle.list.length, 0, `LASTING_KINDS entry “${kind}” must keep turn out of idle`);
  }
  for (const kind of TRIED_KINDS) {
    const entries = [
      { id: 'tu_1', kind: 'turn', handle: 'dev', startedAt: 1, ms: 10, toolCalls: 1 },
      { id: `e_${kind}`, kind, turnId: 'tu_1', handle: 'dev', at: 2 },
    ];
    const s = summarize(entries);
    const expectIdle = LASTING_KINDS.has(kind) ? 0 : 1;
    assert.equal(s.idle.list.length, expectIdle, `TRIED_KINDS entry “${kind}” must be tracked by summarize()`);
  }
});
