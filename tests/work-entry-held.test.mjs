// The ledger’s lookup of a work entry while a commit is held (#2083, server/store-held.mjs, workEntry). The pending
// work list is a new copy after each held event, so a lookup that indexed the list it was handed built an index of the
// conversation’s whole work for each step taken while the store was writing a snapshot: slower than the walk it
// replaced, and enough, with ten agents in a long room, to keep the store behind for good. It reads no copy of the list,
// as a pending item doesn’t (#2602).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ledger } from '../server/ledger.mjs';
import { indexedCount } from '../shared/item-index.mjs';
import { heldStore, until } from './stop-reply-fixture.mjs';

test('work entries looked up while a commit is held are indexed once, not once a held event', async () => {
  const h = await heldStore();
  const { store } = h;
  const ledger = new Ledger({ store });
  for (let i = 0; i < 500; i++) store.emit('work.add', { convId: 'c', entry: { id: `wk${i}`, kind: 'command', state: 'running' } });
  await store.flush();
  assert.equal(ledger.entry('c', 'wk499')?.state, 'running', 'the published list is indexed as it grows, once');
  h.hold();
  const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  const before = indexedCount();
  for (let i = 0; i < 40; i++) {
    ledger.patch('c', `wk${i}`, { state: 'done' });
    assert.equal(ledger.entry('c', `wk${i}`)?.state, 'done', 'the held patch shows');
    assert.equal(ledger.entry('c', `wk${499 - i}`)?.state, 'running');
  }
  assert.equal(store.state.work.c[0].state, 'running', 'and nothing of it is published yet');
  assert.ok(indexedCount() - before < 1_000, `positions indexed for 40 held steps, at most one copy of the 500: ${indexedCount() - before}`);
  assert.equal(ledger.entry('c', 'gone'), null);
  // Nor is the list copied for a read of one entry: the copy is for a reader of the whole list, and costs all of it.
  assert.equal(store.views.get('work:c')?.copy ?? null, null, 'no copy of the list was made');
  h.release();
  await commit;
  await store.flush();
  assert.equal(ledger.entry('c', 'wk3')?.state, 'done', 'released, the published list has it');
  await store.close();
});

test('an entry read while another list’s event is held is the published one, not a view left from an earlier hold', async () => {
  // Two commits back to back, as with a snapshot or ten agents writing: the first hold’s events on this list are
  // published while an event of another list is still held behind the second. A view of this list built during the
  // first hold is then stale: it lacks what was held after its last read, though all of it is published now.
  const h = await heldStore();
  const { store } = h;
  const ledger = new Ledger({ store });
  store.emit('thread', { id: 't', title: 'T', projectId: 'p' });
  store.emit('item.add', { threadId: 't', item: { id: 'i1', kind: 'user', text: 'one' } });
  store.emit('work.add', { convId: 'c', entry: { id: 'cmd1', kind: 'command', state: 'running' } });
  await store.flush();
  h.hold();
  const first = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  ledger.patch('c', 'cmd1', { state: 'background' });
  store.emit('item.patch', { threadId: 't', id: 'i1', patch: { text: 'edited' } });
  assert.equal(ledger.entry('c', 'cmd1')?.state, 'background', 'the read that builds the view');
  assert.equal(store.pending.item('t', 'i1')?.text, 'edited');
  // Held after that read, and not read again while held.
  store.emit('work.add', { convId: 'c', entry: { id: 'cmd2', kind: 'command', state: 'running' } });
  ledger.patch('c', 'cmd1', { state: 'done' });
  store.emit('item.add', { threadId: 't', item: { id: 'i2', kind: 'user', text: 'two' } });
  // The second commit, held at its sync, with another list’s event behind it.
  h.hold();
  const second = store.commit([{ type: 'settings', data: { theme: 'dark' } }]);
  store.emit('item.add', { threadId: 'elsewhere', item: { id: 'x1', kind: 'user', text: 'held behind the second' } });
  h.release();
  await first;
  await until(() => store.state.work.c.length === 2 && Boolean(store.held), 'the first hold’s events published, the second still held');
  assert.deepEqual(
    store.pending.work('c').map((e) => `${e.id}:${e.state}`),
    ['cmd1:done', 'cmd2:running'],
  );
  assert.equal(ledger.entry('c', 'cmd2')?.state, 'running', 'an entry added after the view’s last read');
  assert.equal(ledger.entry('c', 'cmd1')?.state, 'done', 'and one patched after it');
  // The same read of an item, which had the flaw before work entries did.
  assert.equal(store.pending.item('t', 'i2')?.text, 'two');
  // The second commit may not have reached its sync yet: released before it has, nothing would let it go.
  await until(() => h.holding(), 'the second commit held at its sync');
  h.release();
  await second;
  await store.flush();
  await store.close();
});
