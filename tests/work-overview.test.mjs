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
    const get = (q = '') => workOverview(store, 'room', new URLSearchParams(q), async () => null);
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
  }
});
