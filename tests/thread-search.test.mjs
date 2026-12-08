import assert from 'node:assert/strict';
import { test } from 'node:test';
import { threadSearch } from '../server/thread-search.mjs';
import { apply, emptyState } from '../shared/state.mjs';

/** A store whose events and reloads the test sends by hand, for the search index alone. */
function fakeStore() {
  const state = emptyState();
  apply(state, 'thread', { id: 't', kind: 'room' });
  apply(state, 'item.add', { threadId: 't', item: { id: 'a', kind: 'user', text: 'the walrus plan' } });
  /** @type {(ev: any) => void} */
  let heard = () => {};
  /** @type {() => void} */
  let reloaded = () => {};
  const store = { state, subscribe: (/** @type {any} */ f) => (heard = f), onReload: (/** @type {any} */ f) => (reloaded = f) };
  const emit = (/** @type {string} */ type, /** @type {any} */ data) => {
    apply(store.state, type, data);
    heard({ type, data });
  };
  return { store, emit, reload: () => reloaded() };
}
const found = async (/** @type {any} */ search, /** @type {string} */ q) => (await search.search('t', q, 5)).map((/** @type {any} */ h) => h.id);

test('a patch rewrites the item’s entry: its new words are found, its old ones aren’t', async () => {
  const { store, emit } = fakeStore();
  const search = threadSearch(store);
  assert.deepEqual(await found(search, 'walrus'), ['a']);
  emit('item.patch', { threadId: 't', id: 'a', patch: { text: 'the otter plan' } });
  assert.deepEqual(await found(search, 'otter'), ['a']);
  assert.deepEqual(await found(search, 'walrus'), []);
});

test('a removed conversation’s index goes with it, so one of the same id is indexed afresh', async () => {
  const { store, emit } = fakeStore();
  const search = threadSearch(store);
  assert.deepEqual(await found(search, 'walrus'), ['a']);
  emit('remove', { kind: 'thread', id: 't' });
  store.state.threads.t = { id: 't', kind: 'room' };
  store.state.items.t = [{ id: 'b', kind: 'user', text: 'a walrus again' }];
  assert.deepEqual(await found(search, 'walrus'), ['b']);
});

test('a reload, which replaces the state, drops every index', async () => {
  const { store, reload } = fakeStore();
  const search = threadSearch(store);
  assert.deepEqual(await found(search, 'walrus'), ['a']);
  const next = emptyState();
  apply(next, 'thread', { id: 't', kind: 'room' });
  apply(next, 'item.add', { threadId: 't', item: { id: 'c', kind: 'user', text: 'a walrus restored' } });
  store.state = next;
  reload();
  assert.deepEqual(await found(search, 'walrus'), ['c']);
});

test('a cold search shares its paused build and catches patches and new items', async () => {
  const { store, emit } = fakeStore();
  let reads = 0;
  for (let i = 0; i < 600; i++) {
    emit('item.add', {
      threadId: 't',
      item: {
        id: `filler_${i}`,
        kind: 'user',
        get text() {
          reads++;
          return 'filler';
        },
      },
    });
  }
  let yields = 0;
  const gate = Promise.withResolvers();
  const search = threadSearch(store, () => {
    yields++;
    return gate.promise;
  });
  const first = found(search, 'walrus');
  const second = found(search, 'walrus');
  try {
    assert.equal(yields, 1, 'both requests share the first paused batch');
    assert.equal(reads, 255, 'only the first 256 items were indexed, including the original item');
    assert.equal(search.indexOf('t'), null, 'a partial index cannot answer');
    emit('item.patch', { threadId: 't', id: 'a', patch: { text: 'the revised plan' } });
    emit('item.add', { threadId: 't', item: { id: 'new', kind: 'user', text: 'the walrus plan' } });
  } finally {
    gate.resolve();
  }
  assert.deepEqual(await Promise.all([first, second]), [['new'], ['new']]);
  assert.ok(yields > 1, 'the build yields between batches');
});

test('a reload during a cold build uses the new history for its answer', async () => {
  const { store, emit, reload } = fakeStore();
  for (let i = 0; i < 300; i++) emit('item.add', { threadId: 't', item: { id: `filler_${i}`, kind: 'user', text: 'filler' } });
  const gate = Promise.withResolvers();
  const search = threadSearch(store, () => gate.promise);
  const pending = found(search, 'walrus');
  const next = emptyState();
  apply(next, 'thread', { id: 't', kind: 'room' });
  apply(next, 'item.add', { threadId: 't', item: { id: 'after', kind: 'user', text: 'walrus' } });
  store.state = next;
  reload();
  gate.resolve();
  assert.deepEqual(await pending, ['after']);
});
