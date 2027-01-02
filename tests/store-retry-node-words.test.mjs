// Retry on a data folder that still can’t be written (#732): the store’s cause, which every refused write says, agents’
// tools included, gives Postbox’s words and the code, never Node’s message, which names the log’s place on this computer.

import assert from 'node:assert/strict';
import { chmod } from 'node:fs/promises';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { tempDir } from './temp-dirs.mjs';

const asRoot = process.getuid?.() === 0; // root writes in a read-only folder

test('#732: a Retry that can’t reopen the log says so by the code, not the data folder’s place', { skip: asRoot }, async (t) => {
  t.mock.method(console, 'error', () => {}); // the log keeps Node’s text: these lines are expected
  const dir = tempDir('pb-retry-words-');
  const store = await new Store(dir).load();
  await chmod(dir, 0o500);
  try {
    store.emit('project', { id: 'p1', name: 'P', folder: null });
    await store.flush().catch(() => {});
    assert.equal(store.writable, false, 'the write failed and closed the store');
    await assert.rejects(store.reload(), (e) => {
      assert.ok(!e.message.includes(dir), `no path of this computer: ${e.message}`);
      assert.equal(e.message, 'Retry couldn’t reopen the event log (EACCES)');
      return true;
    });
    assert.equal(store.cause.message, 'Retry couldn’t reopen the event log (EACCES)', 'the cause every refused write gives');
  } finally {
    await chmod(dir, 0o700);
    await store.close().catch(() => {});
  }
});
