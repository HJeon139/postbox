// #2112: the incremental overview index (shared/work-overview-index.mjs) answers GET /api/threads/:id/work/overview
// and earlier-turns paging (`?before=`) in O(1) without walking the conversation’s ledger on a live path, while
// staying bit-for-bit identical to summarize() across work.add and work.patch events.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Ledger } from '../server/ledger.mjs';
import { Store } from '../server/store.mjs';
import { workOverview } from '../server/work-overview.mjs';
import { eventsOf } from '../shared/log-lines.mjs';
import { summarize } from '../shared/work.mjs';
import { keepEvent } from '../tools/uat/room-events.mjs';
import { tempDir } from './temp-dirs.mjs';

function makeStore() {
  const store = new Store(null);
  store.emit('project', { id: 'pr_1', name: 'P' });
  store.emit('thread', { id: 'th_1', projectId: 'pr_1', title: 'T' });
  return store;
}

function seedTurns(store) {
  // Turn 1: idle turn (ran a command, nothing lasting), then patched with ms/costUsd/tokens while idle.
  store.emit('work.add', { convId: 'th_1', entry: { id: 'tu_1', kind: 'turn', handle: 'dev', startedAt: 100, ms: 100, toolCalls: 1 } });
  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'wc_1', kind: 'command', turnId: 'tu_1', handle: 'dev', state: 'running', command: 'npm test', at: 101 },
  });
  store.emit('work.patch', { convId: 'th_1', id: 'wc_1', patch: { state: 'failed' } });
  store.emit('work.patch', { convId: 'th_1', id: 'tu_1', patch: { ms: 250, toolCalls: 2, costUsd: 0.05, tokens: { input: 200, output: 50 } } });
  // Turn 2: starts idle (command), then becomes lasting when a file + change arrive.
  store.emit('work.add', { convId: 'th_1', entry: { id: 'tu_2', kind: 'turn', handle: 'rev', startedAt: 200, ms: 300, toolCalls: 1, costUsd: 0.02 } });
  store.emit('work.add', { convId: 'th_1', entry: { id: 'wc_2', kind: 'command', turnId: 'tu_2', handle: 'rev', state: 'done', command: 'ls', at: 201 } });
  store.emit('work.add', {
    convId: 'th_1',
    entry: {
      id: 'wf_1',
      kind: 'file',
      rel: 'a.mjs',
      added: 12,
      deleted: 3,
      lastHandle: 'rev',
      lastAt: 202,
      before: { exists: true, sha256: '1' },
      after: { exists: true, sha256: '2' },
    },
  });
  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'wch_1', kind: 'change', turnId: 'tu_2', fileId: 'wf_1', handle: 'rev', added: 12, deleted: 3, at: 202 },
  });
  // Turn 3: remote host turn with edit + external write + denied command.
  store.emit('work.add', { convId: 'th_1', entry: { id: 'tu_3', kind: 'turn', handle: 'dev', host: 'gpu-1', startedAt: 300, ms: 400, toolCalls: 2 } });
  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'we_1', kind: 'edit', turnId: 'tu_3', handle: 'dev', host: { id: 'h1', name: 'gpu-1' }, path: 'r.mjs', at: 301 },
  });
  store.emit('work.add', { convId: 'th_1', entry: { id: 'wx_1', kind: 'external', turnId: 'tu_3', handle: 'dev', what: 'gh pr comment', at: 302 } });
  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'wc_3', kind: 'command', turnId: 'tu_3', handle: 'dev', state: 'denied', command: 'rm -rf /', at: 303 },
  });
}

test('#2112: incremental workOverview matches summarize across work.add, work.patch, idle transitions, and earlier-turns paging', async () => {
  const store = makeStore();
  const git = async () => ({ files: { wf_1: { state: 'uncommitted' }, wf_2: { state: 'committed' } } });
  await workOverview(store, 'th_1', new URLSearchParams(), git);
  seedTurns(store);

  const ov = await workOverview(store, 'th_1', new URLSearchParams(), git);
  const s = summarize(store.state.work.th_1, { git: await git() });

  assert.deepEqual(ov.total, s.total);
  assert.deepEqual(ov.byState, s.byState);
  assert.equal(ov.flagged, s.flagged);
  assert.equal(ov.commandCount, s.commands.length);
  assert.equal(ov.failedCount, s.commands.filter((c) => c.state === 'failed').length);
  assert.equal(ov.externalCount, s.external.length);
  assert.deepEqual(ov.effort, s.effort);
  const { list: _idle, ...expectedIdle } = s.idle;
  assert.deepEqual(ov.idle, expectedIdle);
  assert.deepEqual(ov.byAgent, s.byAgent);
  assert.equal(ov.editCount, 1);
  assert.equal(ov.hosts.length, 1);
  assert.equal(ov.latestAlerts, 1);
  assert.equal(ov.failedNow, true);
  assert.equal(ov.turnCount, 3);
  assert.deepEqual(
    ov.lines.map((l) => l.t.id),
    ['tu_3', 'tu_2', 'tu_1'],
  );

  // Earlier-turns page (`before=tu_3`) returns tu_2 and tu_1 with exact total turnCount.
  const earlier = await workOverview(store, 'th_1', new URLSearchParams('before=tu_3'), git);
  assert.equal(earlier.turnCount, 3);
  assert.deepEqual(
    earlier.lines.map((l) => l.t.id),
    ['tu_2', 'tu_1'],
  );
  assert.equal(earlier.nextBefore, 'tu_1');
});

test('#2112: live workOverview and earlier-turns paging do not re-read already-indexed ledger entries', async () => {
  const store = makeStore();
  const git = async () => ({ files: {} });
  for (let i = 0; i < 40; i++) {
    store.emit('work.add', { convId: 'th_1', entry: { id: `tu_${i}`, kind: 'turn', handle: 'dev', startedAt: 1000 + i, ms: 50, toolCalls: 1 } });
    store.emit('work.add', {
      convId: 'th_1',
      entry: { id: `wc_${i}`, kind: 'command', turnId: `tu_${i}`, handle: 'dev', state: 'done', command: 'echo ok', at: 1000 + i },
    });
  }
  // Warm once on the real array.
  const first = await workOverview(store, 'th_1', new URLSearchParams(), git);
  assert.equal(first.turnCount, 40);

  // Replace the array slot with a Proxy that forbids reading any older index < 70 (beyond room-refs’s bounded last-2-turns tail read).
  const raw = store.state.work.th_1;
  let oldReads = 0;
  let guard = false;
  const proxied = new Proxy(raw, {
    get(target, prop, receiver) {
      if (guard && typeof prop === 'string' && /^\d+$/.test(prop) && Number(prop) < 70) oldReads++;
      return Reflect.get(target, prop, receiver);
    },
  });
  store.state.work.th_1 = proxied;
  // Warm WeakMap key for the proxy once, then enable the guard and add a new live turn.
  await workOverview(store, 'th_1', new URLSearchParams(), git);
  guard = true;
  store.emit('work.add', { convId: 'th_1', entry: { id: 'tu_live', kind: 'turn', handle: 'dev', startedAt: 9999, ms: 10, toolCalls: 1 } });
  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'wc_live', kind: 'command', turnId: 'tu_live', handle: 'dev', state: 'failed', command: 'fail', at: 9999 },
  });

  const live = await workOverview(store, 'th_1', new URLSearchParams(), git);
  assert.equal(live.turnCount, 41);
  assert.equal(live.failedCount, 1);
  const page = await workOverview(store, 'th_1', new URLSearchParams(`before=${live.nextBefore}`), git);
  assert.equal(page.lines.length, 8);
  assert.equal(oldReads, 0, 'live overview and earlier-turns page must not walk already-indexed entries');
});

async function assertParity(store, git) {
  const ov = await workOverview(store, 'th_1', new URLSearchParams(), git);
  const s = summarize(store.state.work.th_1, { git: await git() });
  const { list: _idle, ...expectedIdle } = s.idle;
  const failedCmds = s.commands.filter((c) => c.state === 'failed' || c.state === 'denied').reverse();
  const okCmds = s.commands.filter((c) => c.state !== 'failed' && c.state !== 'denied').reverse();
  const expectedCmdIds = [...failedCmds, ...okCmds].slice(0, 3).map((c) => c.id);
  const byFile = new Map();
  for (const e of s.edits) {
    const k = JSON.stringify([e.host?.id, e.path]);
    const row = byFile.get(k);
    if (!row || (row.at ?? 0) < (e.at ?? 0)) byFile.set(k, row ? { ...row, at: e.at } : e);
  }
  const expectedEdits = [...byFile.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, 3);
  assert.deepEqual(ov.effort, s.effort);
  assert.deepEqual(ov.idle, expectedIdle);
  assert.deepEqual(ov.byAgent, s.byAgent);
  assert.equal(ov.commandCount, s.commands.length);
  assert.equal(ov.failedCount, s.commands.filter((c) => c.state === 'failed').length);
  assert.deepEqual(
    ov.commands.map((c) => c.id),
    expectedCmdIds,
  );
  assert.deepEqual(
    ov.edits.map((e) => [e.id, e.at]),
    expectedEdits.map((e) => [e.id, e.at]),
  );
  return ov;
}

test('#2112: work.patch on a warm populated index keeps full parity and avoids double-counting un-ingested commands', async () => {
  const store = makeStore();
  const git = async () => ({ files: { wf_1: { state: 'uncommitted' } } });
  seedTurns(store);
  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'we_1b', kind: 'edit', turnId: 'tu_3', handle: 'dev', host: { id: 'h1', name: 'gpu-1' }, path: 'r.mjs', at: 320 },
  });
  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'we_2', kind: 'edit', turnId: 'tu_3', handle: 'dev', host: { id: 'h1', name: 'gpu-1' }, path: 'z.mjs', at: 350 },
  });
  // Warm on the populated ledger so subsequent patches exercise noteWorkPatched directly.
  await assertParity(store, git);

  // Patch lasting turn (tu_2) and idle turn (tu_1).
  store.emit('work.patch', { convId: 'th_1', id: 'tu_2', patch: { ms: 600, toolCalls: 4, costUsd: 0.11, tokens: { input: 400, output: 100 } } });
  await assertParity(store, git);
  store.emit('work.patch', { convId: 'th_1', id: 'tu_1', patch: { ms: 500, toolCalls: 5, costUsd: 0.09, tokens: { input: 300, output: 80 } } });
  await assertParity(store, git);

  // Patch commands across failed / done / denied transitions.
  store.emit('work.patch', { convId: 'th_1', id: 'wc_1', patch: { state: 'done' } });
  await assertParity(store, git);
  store.emit('work.patch', { convId: 'th_1', id: 'wc_2', patch: { state: 'failed' } });
  await assertParity(store, git);
  store.emit('work.patch', { convId: 'th_1', id: 'wc_2', patch: { state: 'denied' } });
  await assertParity(store, git);

  // Patch an edit with a newer timestamp so it moves ahead of we_2.
  store.emit('work.patch', { convId: 'th_1', id: 'we_1', patch: { at: 400 } });
  const afterEdit = await assertParity(store, git);
  assert.equal(afterEdit.edits[0].id, 'we_1');

  // Add a command AND patch it to failed between two overview reads: must count once, not twice.
  store.emit('work.add', {
    convId: 'th_1',
    entry: { id: 'wc_unseen', kind: 'command', turnId: 'tu_2', handle: 'rev', state: 'running', command: 'npm run check', at: 500 },
  });
  store.emit('work.patch', { convId: 'th_1', id: 'wc_unseen', patch: { state: 'failed' } });
  const afterUnseen = await assertParity(store, git);
  assert.equal(afterUnseen.failedCount, 1);
});

test('#2112: stored work.patch events carry no prior (same size as main) while live stream listeners receive prior', async () => {
  const dir = tempDir('pb-work-patch-size-');
  const store = new Store(dir);
  await store.load();
  const ledger = new Ledger({ store, dataDir: dir });
  store.emit('project', { id: 'pr_1', name: 'P' });
  store.emit('thread', { id: 'th_1', projectId: 'pr_1', title: 'T' });
  ledger.add('th_1', { id: 'tu_1', kind: 'turn', handle: 'dev', startedAt: 100, ms: 10, toolCalls: 1 });
  ledger.add('th_1', { id: 'wc_1', kind: 'command', turnId: 'tu_1', handle: 'dev', state: 'running', command: 'npm test', at: 101 });

  /** @type {any[]} */
  const live = [];
  store.subscribe((ev) => ev.type === 'work.patch' && live.push(ev));
  // With no event stream open (liveStreams === 0), prior is skipped completely.
  ledger.patch('th_1', 'wc_1', { exit: 0 });
  assert.equal(Object.hasOwn(live[0].data, 'prior'), false, 'no prior built when no stream is open');

  // With a stream open (liveStreams > 0), live listeners get prior (or null), while disk + backlog keep only the patch.
  store.liveStreams = 1;
  const patch = { state: 'failed', exit: 1 };
  ledger.patch('th_1', 'wc_1', patch);
  ledger.add('th_1', { id: 'wcm_1', kind: 'commit', turnId: 'tu_1', handle: 'dev', sha: 'abc123', at: 102 });
  ledger.patch('th_1', 'wcm_1', { left: true });
  const ev = live[1];
  await store.flush();
  const [seg] = await store.segments();
  const backlogPatch = store.since(0)?.find((e) => e.type === 'work.patch' && e.seq === ev.seq);
  await store.close();

  assert.equal(live.length, 3);
  assert.equal(live[1].data.prior?.kind, 'command');
  assert.equal(live[1].data.prior?.state, 'running');
  assert.equal(live[1].data.prior?.command, 'npm test');
  assert.equal(live[2].data.prior, null, 'live patch for a kind needing no prior carries prior: null');
  assert.equal(Object.hasOwn(keepEvent(ev.seq, 'work.patch', live[1].data)?.data ?? {}, 'prior'), false, 'keepEvent drops prior');

  const parsed = readFileSync(join(dir, seg.name), 'utf8')
    .trim()
    .split('\n')
    .flatMap(eventsOf)
    .find((e) => e.seq === ev.seq && e.type === 'work.patch');
  assert.ok(parsed, 'work.patch line written to disk');
  assert.equal(Object.hasOwn(parsed.data, 'prior'), false, 'stored work.patch must not carry prior');
  const expectedOnMain = JSON.stringify({ seq: ev.seq, type: 'work.patch', data: { convId: 'th_1', id: 'wc_1', patch } });
  assert.equal(JSON.stringify(parsed).length, expectedOnMain.length, 'stored work.patch must be the exact same size as on main');
  assert.deepEqual(backlogPatch?.data, { convId: 'th_1', id: 'wc_1', patch });
});
