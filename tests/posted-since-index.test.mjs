// The index behind “posted since” (server/posted-since.mjs, #1044): where a take’s search ends, and when a warm index
// is dropped because the posts it names may be gone. A REJECTED stand-in also drops it, but no handler the reducer
// keeps changes the state when it throws (tests/state-reject-contract.test.mjs), so no public path makes it stale.

import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { test } from 'node:test';
import { Bus } from '../server/bus.mjs';
import { postedSince, postPosition } from '../server/posted-since.mjs';
import { Store } from '../server/store.mjs';
import { Threads } from '../server/threads.mjs';
import { disk, handleWith } from './store-jsonl-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A finished message from alpha. @param {string} id */
const fromAlpha = (id) => ({ id, kind: 'agent', handle: 'alpha', text: id, status: 'done' });

test('an entry sent after its sender’s last post names none of the posts before it', () => {
  const store = new Store(null);
  store.emit('thread', { id: 'th_c', members: [] });
  const threads = new Threads({ store, bus: new Bus() });
  threads.addItem('th_c', fromAlpha('it_1'));
  threads.addItem('th_c', fromAlpha('it_2'));
  // The entry for it_1 enters the inbox only now, after both posts, as an Allow delivers an older message.
  assert.deepEqual(postedSince(store, { threadId: 'th_c', itemId: 'it_1', from: 'alpha', postCursor: postPosition(store) }), []);
});

/** A store on disk whose next event log write fails with EIO once `failNext()` is called. */
async function failingStore() {
  let fail = false;
  const io = disk({
    open: async (/** @type {any} */ path, /** @type {any[]} */ ...args) => {
      const fh = await fs.open(path, ...args);
      if (!/events-\d+\.jsonl$/.test(String(path))) return fh;
      return handleWith(fh, {
        write: async (/** @type {any[]} */ ...a) => {
          if (!fail) return fh.write(...a);
          fail = false;
          throw Object.assign(new Error('disk write refused'), { code: 'EIO' });
        },
      });
    },
  });
  const store = await new Store(tempDir('pb-posted-since-'), { io }).load();
  return { store, failNext: () => (fail = true) };
}

test('after Retry reloads the disk, a take doesn’t name a post the failed write lost', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { store, failNext } = await failingStore();
  t.after(() => store.close().catch(() => {}));
  store.emit('thread', { id: 'th_c', members: [] });
  const threads = new Threads({ store, bus: new Bus() });
  threads.addItem('th_c', fromAlpha('it_original'));
  await store.flush();
  const entry = { threadId: 'th_c', itemId: 'it_original', from: 'alpha', postCursor: postPosition(store) };
  assert.deepEqual(postedSince(store, entry), [], 'the index is warm before the outage');

  failNext();
  threads.addItem('th_c', fromAlpha('it_lost'));
  assert.deepEqual(postedSince(store, entry), ['it_lost'], 'the post is in memory');
  await store.flush().catch(() => {}); // rejects: the write failed, and writes closed
  assert.equal(store.writable, false, 'writes closed');

  await store.reload();
  assert.equal(store.pending.item('th_c', 'it_lost'), undefined, 'the disk never kept the post');
  assert.deepEqual(postedSince(store, entry), []);
});
