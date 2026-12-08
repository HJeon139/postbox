import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemsRoute } from '../server/items-routes.mjs';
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

test('removing a room during a cold build discards the index even if the id is used again', async () => {
  const { store, emit } = fakeStore();
  for (let i = 0; i < 260; i++) emit('item.add', { threadId: 't', item: { id: `filler_${i}`, kind: 'user', text: 'filler' } });
  const gate = Promise.withResolvers();
  const search = threadSearch(store, () => gate.promise);
  const pending = found(search, 'walrus');
  emit('remove', { kind: 'thread', id: 't' });
  gate.resolve();
  assert.deepEqual(await pending, []);
  assert.equal(search.indexOf('t'), null, 'the old build published no index after removal');
  emit('thread', { id: 't', kind: 'room' });
  emit('item.add', { threadId: 't', item: { id: 'new', kind: 'user', text: 'walrus' } });
  assert.deepEqual(await found(search, 'walrus'), ['new']);
});

test('a reload while replaying changes against a cold index cannot install the old index', async () => {
  const { store, emit, reload } = fakeStore();
  for (let i = 0; i < 256; i++) emit('item.add', { threadId: 't', item: { id: `filler_${i}`, kind: 'user', text: 'filler' } });
  const readPause = Promise.withResolvers();
  const replayPause = Promise.withResolvers();
  const replayReached = Promise.withResolvers();
  let yields = 0;
  const search = threadSearch(store, () => {
    if (++yields === 1) return readPause.promise;
    replayReached.resolve();
    return replayPause.promise;
  });
  const pending = found(search, 'walrus');
  for (let i = 0; i < 257; i++) emit('item.add', { threadId: 't', item: { id: `change_${i}`, kind: 'user', text: 'walrus' } });
  readPause.resolve();
  await Promise.race([replayReached.promise, pending.then(() => assert.fail('the build returned without yielding during replay'))]);
  const next = emptyState();
  apply(next, 'thread', { id: 't', kind: 'room' });
  apply(next, 'item.add', { threadId: 't', item: { id: 'reloaded', kind: 'user', text: 'walrus' } });
  store.state = next;
  reload();
  replayPause.resolve();
  assert.deepEqual(await pending, ['reloaded']);
});

test('a search that captured a warm index before Retry reads the new index', async () => {
  const { store, reload } = fakeStore();
  const search = threadSearch(store);
  await found(search, 'walrus');
  const pending = found(search, 'walrus');
  const next = emptyState();
  apply(next, 'thread', { id: 't', kind: 'room' });
  apply(next, 'item.add', { threadId: 't', item: { id: 'fresh', kind: 'user', text: 'walrus' } });
  store.state = next;
  reload();
  assert.deepEqual(await pending, ['fresh']);
});

test('the HTTP search retries a response from a previous state', async () => {
  const { store } = fakeStore();
  const gate = Promise.withResolvers();
  const hit = (id) => [{ id, terms: ['walrus'], item: { id, kind: 'user', text: `${id} walrus` } }];
  let requests = 0;
  const search = { search: () => (++requests === 1 ? gate.promise : Promise.resolve(hit('fresh'))) };
  const url = new URL('http://localhost/api/threads/t/search?q=walrus');
  const pending = itemsRoute(store, search, url.pathname, 'GET', url);
  store.state = { ...store.state, seq: 20 };
  gate.resolve(hit('old'));
  const answer = await pending;
  assert.equal(answer.seq, 20);
  assert.deepEqual(
    answer.hits.map(({ id }) => id),
    ['fresh'],
  );
  assert.equal(requests, 2);
});

test('the HTTP search refuses a room deleted while its response is pending', async () => {
  const { store, emit } = fakeStore();
  const gate = Promise.withResolvers();
  const url = new URL('http://localhost/api/threads/t/search?q=walrus');
  const pending = itemsRoute(store, { search: () => gate.promise }, url.pathname, 'GET', url);
  emit('remove', { kind: 'thread', id: 't' });
  gate.resolve([]);
  await assert.rejects(pending, { status: 404, message: /conversation doesn’t exist/ });
});

test('a warm search returns the source fields of a newly added item', async () => {
  const { store, emit } = fakeStore();
  const search = threadSearch(store);
  await found(search, 'walrus');
  const item = { id: 'new', kind: 'agent', handle: 'harbor', text: 'an orca sighting' };
  emit('item.add', { threadId: 't', item });
  const [hit] = await search.search('t', 'orca', 5);
  assert.equal(hit.id, 'new');
  assert.deepEqual(hit.item, item);
});

test('the next search can build a new index after the first build fails', async () => {
  const { store, emit } = fakeStore();
  for (let i = 0; i < 256; i++) emit('item.add', { threadId: 't', item: { id: `filler_${i}`, kind: 'user', text: 'filler' } });
  let attempts = 0;
  const search = threadSearch(store, async () => {
    if (++attempts === 1) throw new Error('the build failed at its first yield');
  });
  await assert.rejects(found(search, 'walrus'), /the build failed at its first yield/);
  assert.deepEqual(await found(search, 'walrus'), ['a']);
});

test('when an item changes twice during a cold build its last change sets the tie order', async () => {
  const { store, emit } = fakeStore();
  for (let i = 0; i < 255; i++) emit('item.add', { threadId: 't', item: { id: `filler_${i}`, kind: 'user', text: 'filler' } });
  emit('item.add', { threadId: 't', item: { id: 'b', kind: 'user', text: 'plan' } });
  const pause = Promise.withResolvers();
  const search = threadSearch(store, () => pause.promise);
  const pending = found(search, 'walrus');
  emit('item.patch', { threadId: 't', id: 'a', patch: { text: 'walrus first' } });
  emit('item.patch', { threadId: 't', id: 'b', patch: { text: 'walrus second' } });
  emit('item.patch', { threadId: 't', id: 'a', patch: { text: 'walrus third' } });
  pause.resolve();
  assert.deepEqual(await pending, ['b', 'a']);
});
