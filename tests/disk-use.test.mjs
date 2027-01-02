import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { DISK_USE_FRESH_MS, diskUse, GRACE_MS, inWorker, stopDiskUse } from '../server/disk-use.mjs';
import { folderSize } from '../server/folder-size.mjs';
import { tempDir } from './temp-dirs.mjs';

const statfs = async () => ({ bsize: 4096, bavail: 1000 });
/** A worker that never answers, as one whose disk hangs on a read; it ends by itself after 3 seconds, not answering. */
const HANGS = new URL('data:text/javascript,setTimeout(() => {}, 3000)');
/** A worker that answers at once, as on a small folder. */
const ANSWERS = new URL('data:text/javascript,import { parentPort } from "node:worker_threads"; parentPort.postMessage({ bytes: 7, partial: false })');

test('diskUse answers what the data folder takes and what its disk has free, and no more', async () => {
  const dir = tempDir('pb-disk-use-');
  const got = await diskUse(dir, { statfs, measure: async () => ({ bytes: 1234, partial: false }) });
  assert.deepEqual(got, { used: 1234, free: 4096 * 1000, partial: false });
});

test('diskUse measures the data folder once for every ask within a minute, then again', async () => {
  const dir = tempDir('pb-disk-use-');
  let measured = 0;
  let clock = 0;
  const opts = { statfs, now: () => clock, measure: async () => ({ bytes: ++measured, partial: false }) };
  const [a, b] = await Promise.all([diskUse(dir, opts), diskUse(dir, opts)]);
  clock = DISK_USE_FRESH_MS;
  const c = await diskUse(dir, opts);
  assert.deepEqual([a.used, b.used, c.used, measured], [1, 1, 1, 1], 'two asks at once and one a minute on share one measure');
  clock = DISK_USE_FRESH_MS + 1;
  assert.equal((await diskUse(dir, opts)).used, 2, 'past a minute, it measures again');
});

test('diskUse keeps no failed measure: the next ask measures again', async () => {
  const dir = tempDir('pb-disk-use-');
  let tries = 0;
  const measure = async () => {
    if (++tries === 1) throw new Error('the worker stopped');
    return { bytes: 5, partial: false };
  };
  await assert.rejects(diskUse(dir, { statfs, measure }), /the worker stopped/);
  assert.equal((await diskUse(dir, { statfs, measure })).used, 5);
});

test('diskUse measures in a worker, as folderSize does on the server’s own thread', async () => {
  const dir = tempDir('pb-disk-use-');
  mkdirSync(join(dir, 'blobs'));
  writeFileSync(join(dir, 'blobs', 'one'), Buffer.alloc(200_000, 7));
  const got = await diskUse(dir, { statfs });
  assert.deepEqual({ used: got.used, partial: got.partial }, { used: folderSize(dir).bytes, partial: false });
});

test('diskUse of a data folder that is itself a link measures the folder it leads to, in the worker too', async () => {
  const dir = tempDir('pb-disk-use-');
  writeFileSync(join(dir, 'one'), Buffer.alloc(200_000, 7));
  const link = join(tempDir('pb-disk-use-link-'), 'data');
  symlinkSync(dir, link);
  const got = await diskUse(link, { statfs });
  assert.deepEqual({ used: got.used, partial: got.partial }, { used: folderSize(dir).bytes, partial: false });
});

test('inWorker stops a worker that hasn’t answered by its limit and the grace after it, and says why', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const terminate = t.mock.method(Worker.prototype, 'terminate');
  const measuring = inWorker(tempDir('pb-disk-use-'), 0, { script: HANGS });
  t.mock.timers.tick(GRACE_MS);
  await assert.rejects(measuring, /^Error: Measuring the data folder took over 5 seconds, so it was stopped\.$/);
  assert.equal(terminate.mock.callCount(), 1, 'the worker is stopped, not left to run');
});

test('stopDiskUse stops the worker measuring its data folder, and leaves another Postbox’s measure running', async (t) => {
  const terminate = t.mock.method(Worker.prototype, 'terminate');
  const [mine, theirs] = [tempDir('pb-disk-use-'), tempDir('pb-disk-use-')];
  const measuring = inWorker(mine, 10_000, { script: HANGS });
  const stopped = assert.rejects(measuring, { status: 503, message: /^Postbox is closing, so it stopped measuring the data folder\./ });
  const other = inWorker(theirs, 10_000, { script: ANSWERS });
  await stopDiskUse(mine);
  assert.equal(terminate.mock.callCount(), 1, 'its own worker, once');
  await stopped;
  assert.deepEqual(await other, { bytes: 7, partial: false }, 'the other folder’s measure still answers');
  await stopDiskUse(mine);
  assert.equal(terminate.mock.callCount(), 1, 'nothing left to stop');
});

test('inWorker says a worker that stops by itself, with no stopDiskUse, failed, with its exit code', async () => {
  const measuring = inWorker(tempDir('pb-disk-use-'), 10_000, { script: new URL('data:text/javascript,process.exit(3)') });
  await assert.rejects(measuring, (/** @type {any} */ e) => {
    assert.equal(e.message, 'The worker measuring the data folder stopped (exit code 3).');
    assert.equal(e.status, undefined, 'a failure, logged by the route as one');
    return true;
  });
});
