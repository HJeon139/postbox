// #2602: emits held until their line is synced (server/store-synced.mjs). A run that throws after it emitted is refused
// whole, so none of what it emitted is held, written or heard.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { heardOnceSynced } from '../server/store-synced.mjs';

test('#2602 a run held for its sync that emits and then throws leaves nothing of it held, written or heard', async () => {
  const store = new Store(null);
  /** @type {any[]} */
  const heard = [];
  store.subscribe((/** @type {any} */ ev) => heard.push(ev));
  const run = () => {
    store.emit('settings', { theme: 'dark' });
    throw new Error('refused halfway');
  };
  assert.throws(() => heardOnceSynced(store, run), { message: 'refused halfway' });
  assert.deepEqual([store.held, store.queue.length, store.heldLog.length], [0, 0, 0], 'nothing of it is held');
  store.emit('settings', { theme: 'light' });
  await store.flush();
  assert.deepEqual(
    heard.map((ev) => ev.data.theme),
    ['light'],
    'only the next emit is heard',
  );
});
