import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workOverview } from '../server/work-overview.mjs';

function ledger(size) {
  const entries = [{ id: 'file', kind: 'file', rel: 'new.mjs', added: 1, before: { exists: false }, after: { exists: true } }];
  for (let i = 0; i < size; i++) {
    const turnId = `t${i}`;
    entries.push({ id: turnId, kind: 'turn', handle: 'agent' });
    entries.push({ id: `command${i}`, kind: 'command', turnId, handle: 'agent', state: 'done', command: 'node check.mjs' });
  }
  return { epoch: 'ep', state: { seq: 12345, threads: { room: {} }, items: {}, work: { room: entries } } };
}

test('an overview keeps totals exact without sending older ledger entries', async () => {
  for (const size of [300, 30_000]) {
    const store = ledger(size);
    let gitReads = 0;
    const get = (q = '') =>
      workOverview(store, 'room', new URLSearchParams(q), async () => {
        gitReads++;
        return null;
      });
    const first = await get();
    assert.equal(first.seq, 12345);
    assert.equal(first.effort.turns, size);
    assert.equal(first.turnCount, size);
    assert.equal(first.commandCount, size);
    assert.equal(first.commands.length, 3);
    assert.equal(first.lines.length, 8);
    assert.equal(first.lines[0].t.id, `t${size - 1}`);
    assert.ok(Buffer.byteLength(JSON.stringify(first)) < 5000);
    const earlier = await get(`before=${first.nextBefore}`);
    assert.equal(earlier.lines[0].t.id, `t${size - 9}`);
    assert.equal(earlier.turnCount, size);
    assert.equal(gitReads, 1);
  }
});

test('file states, command failures, agents and host edits keep complete totals behind their previews', async () => {
  const store = ledger(0);
  const entries = store.state.work.room;
  for (let i = 0; i < 60; i++) {
    const t = `t${i}`;
    const handle = `agent${i}`;
    entries.push(
      { id: t, kind: 'turn', handle },
      { id: `file${i}`, kind: 'file', rel: `src/${i}.mjs`, added: 4 },
      { id: `cmd${i}`, kind: 'command', turnId: t, handle, command: 'npm test', state: i < 10 ? 'failed' : 'done' },
      { id: `edit${i}`, kind: 'edit', turnId: t, host: { id: 'one' }, path: `/src/${i}.mjs` },
    );
  }
  const overview = await workOverview(store, 'room', new URLSearchParams(), async () => null);
  assert.equal(overview.groups[0].total, 61);
  assert.equal(overview.groups[0].files.length, 53);
  assert.equal(overview.total.added, 241);
  assert.equal(overview.effort.turns, 60);
  assert.equal(overview.byAgent.length, 40);
  assert.equal(overview.failedCount, 10);
  assert.deepEqual(
    overview.commands.map((row) => row.id),
    ['cmd9', 'cmd8', 'cmd7'],
  );
  assert.equal(overview.editCount, 60);
  assert.equal(overview.edits.length, 3);
});
