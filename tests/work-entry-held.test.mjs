// The ledger’s lookup of a work entry while a commit is held (#2083, server/store-held.mjs, workEntry). The pending
// work list is a new copy after each held event, so a lookup that indexed the list it was handed built an index of the
// conversation’s whole work for each step taken while the store was writing a snapshot: slower than the walk it
// replaced, and enough, with ten agents in a long room, to keep the store behind for good. It reads the view’s own
// entries, as a pending item does, which are indexed once.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ledger } from '../server/ledger.mjs';
import { buildCount } from '../shared/item-index.mjs';
import { heldStore } from './stop-reply-fixture.mjs';

test('work entries looked up while a commit is held are indexed once, not once a held event', async () => {
  const h = await heldStore();
  const { store } = h;
  const ledger = new Ledger({ store });
  for (let i = 0; i < 500; i++) store.emit('work.add', { convId: 'c', entry: { id: `wk${i}`, kind: 'command', state: 'running' } });
  await store.flush();
  h.hold();
  const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  const before = buildCount();
  for (let i = 0; i < 40; i++) {
    ledger.patch('c', `wk${i}`, { state: 'done' });
    assert.equal(ledger.entry('c', `wk${i}`)?.state, 'done', 'the held patch shows');
    assert.equal(ledger.entry('c', `wk${499 - i}`)?.state, 'running');
  }
  assert.equal(store.state.work.c[0].state, 'running', 'and nothing of it is published yet');
  assert.ok(buildCount() - before <= 2, `lists indexed from scratch for 40 held steps: ${buildCount() - before}`);
  assert.equal(ledger.entry('c', 'gone'), null);
  h.release();
  await commit;
  await store.flush();
  assert.equal(ledger.entry('c', 'wk3')?.state, 'done', 'released, the published list has it');
  await store.close();
});
