// What one run of code emits is one line of the log (server/store-run.mjs), so a kill or a power cut leaves all of it
// or none, whatever else the store is doing: a listener that emits, a flush, a snapshot, a commit that fails and a Retry.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { eventsOf } from '../shared/log-lines.mjs';
import { Disk } from './review-store-disk.mjs';
import { random } from './seeded-random.mjs';
import { tempDir } from './temp-dirs.mjs';

const thread = (/** @type {string} */ id) => ({ id, members: [] });
const theme = (/** @type {string} */ name) => ({ type: 'settings', data: { theme: name } });
const turn = () => new Promise((ok) => setImmediate(ok));
/** The log’s lines, each as the seqs in it. @param {Store} store */
async function lines(store) {
  const dir = /** @type {string} */ (store.dir);
  const names = (await readdir(dir)).filter((n) => /^events-/.test(n));
  const texts = await Promise.all(names.map((n) => readFile(join(dir, n), 'utf8')));
  return texts.flatMap((t) => t.split('\n').filter(Boolean)).map((l) => eventsOf(l).map((e) => e.seq));
}

test('what one run of code emits is one line, and the next run’s is another', async () => {
  const store = await new Store(tempDir('pb-same-run-')).load();
  store.emit('thread', thread('a'));
  store.emit('thread', thread('b'));
  await turn();
  store.emit('thread', thread('c'));
  await store.flush();
  assert.deepEqual(await lines(store), [[1, 2], [3]]);
  await store.close();
});

test('a listener’s emit comes after the one it heard, in the same line, and one that throws loses nothing', async () => {
  const dir = tempDir('pb-same-run-');
  const store = await new Store(dir).load();
  store.subscribe((/** @type {any} */ ev) => {
    if (ev.data.id === 'a') store.emit('thread', thread('heard a'));
    if (ev.data.id === 'b') throw new Error('a listener’s own fault');
  });
  store.emit('thread', thread('a'));
  assert.throws(() => store.emit('thread', thread('b')), /a listener’s own fault/);
  await store.close();
  const again = await new Store(dir).load();
  assert.deepEqual(Object.keys(again.state.threads), ['a', 'heard a', 'b']);
  assert.deepEqual([again.lost, await lines(again)], [null, [[1, 2, 3]]]);
  await again.close();
});

test('a flush asked for in the middle of a run waits for its end, and doesn’t part it', async () => {
  const store = await new Store(tempDir('pb-same-run-')).load();
  store.emit('thread', thread('a'));
  const flushed = store.flush();
  store.emit('thread', thread('b'));
  await flushed;
  assert.deepEqual(await lines(store), [[1, 2]]);
  assert.equal(store.savedThrough, 2);
  await store.close();
});

test('a snapshot due between two emits that share a mark never cuts through a line', async () => {
  // Two commits share one sync, and whoever waited for each emits a few microtasks apart, as the writer goes on.
  for (let a = 0; a < 7; a++)
    for (let b = 0; b < 7; b++) {
      const dir = tempDir('pb-same-run-');
      const store = await new Store(dir, { snapshotEvery: 4 }).load();
      void store.commit([theme('light')]);
      const after = async (/** @type {Promise<any>} */ commit, /** @type {number} */ depth, /** @type {string} */ id) => {
        await commit;
        for (let i = 0; i < depth; i++) await null;
        store.emit('thread', thread(id));
      };
      await Promise.all([after(store.commit([theme('system')]), a, 'one'), after(store.commit([theme('dark'), theme('light')]), b, 'two')]);
      while (store.running || store.queue.length) await turn(); // the snapshot, before close() asks for a sync
      await store.close();
      const again = await new Store(dir).load();
      assert.deepEqual([Object.keys(again.state.threads).sort(), again.lost], [['one', 'two'], null], `${a} and ${b} microtasks`);
      await again.close();
    }
});

test('a run that emits past 8 MiB is more than one line, whole all the same', async () => {
  const dir = tempDir('pb-same-run-');
  const store = await new Store(dir).load();
  const long = 'x'.repeat(5 * 1024 * 1024);
  for (const id of ['a', 'b', 'c']) store.emit('thread', { ...thread(id), title: long });
  await store.close();
  const again = await new Store(dir).load();
  assert.deepEqual(
    [Object.keys(again.state.threads), await lines(again)],
    [
      ['a', 'b', 'c'],
      [[1, 2], [3]],
    ],
  );
  await again.close();
});

test('a message and its wake are both there or neither, over 300 random rooms with commits, failed writes and syncs, Retry and power cuts', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  const tally = { retries: 0, cuts: 0 };
  for (let seed = 1; seed <= 300; seed++) {
    const draw = random(seed);
    const dir = tempDir('pb-same-run-');
    let disk = new Disk(draw);
    const open = () => new Store(dir, { io: /** @type {any} */ (disk), snapshotEvery: 4 + draw(20) }).load();
    let store = await open();
    store.emit('thread', thread('th'));
    store.emit('item.add', { threadId: 'th', item: { id: 'it', kind: 'block', v: 0 } });
    await store.flush();
    let v = 0;
    const same = (/** @type {string} */ when) => {
      const now = store.item('th', 'it').v;
      assert.equal(store.state.inbox.s?.at(-1)?.v ?? 0, now, `seed ${seed}, ${when}`);
      return now;
    };
    for (let step = 0; step < 10; step++) {
      if (!draw(3))
        disk.fault = { on: 'log', op: /** @type {const} */ (['write', 'sync'])[draw(2)], landed: /** @type {const} */ (['none', 'half', 'all'])[draw(3)] };
      const commit = draw(2) ? store.commit([theme('system')]).catch(() => {}) : null;
      for (let n = draw(3); n > 0; n--) {
        v++;
        store.emit('item.patch', { threadId: 'th', id: 'it', patch: { v } });
        if (!draw(3)) void store.flush().catch(() => {});
        store.emit('entry.add', { sessionId: 's', entry: { id: `e${v}`, v } });
      }
      for (let n = draw(8); n > 0; n--) await turn();
      if (!draw(4)) {
        disk = disk.cut();
        await commit;
        store = await open();
        tally.cuts++;
        v = same('after a power cut');
        continue;
      }
      await commit;
      await store.flush().catch(() => {});
      same('after a step');
      disk.fault = null;
      if (store.writable) continue;
      await store.reload();
      tally.retries++;
      v = same('after a Retry');
    }
    await store.close();
  }
  assert.ok(tally.retries > 100 && tally.cuts > 100, JSON.stringify(tally));
});
