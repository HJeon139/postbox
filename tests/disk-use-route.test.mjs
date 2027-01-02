// GET /api/settings/disk (#2230): what Settings › Backends says of the disk, through the server’s own request handler,
// as it is at boot (start({ listen: false })).

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { diskUse, inWorker } from '../server/disk-use.mjs';
import { folderSize } from '../server/folder-size.mjs';
import { fakeRequest } from './fake-http.mjs';
import { allowServerLog } from './server-log.mjs';
import { tempDir } from './temp-dirs.mjs';

process.env.POSTBOX_BACKENDS = 'mock';
const { start } = await import('../server/index.mjs');

const PORT = 4478;
const dir = tempDir('pb-disk-route-');
const app = await start({ port: PORT, dataDir: dir, fresh: true, demo: false, quiet: true, claudeHome: dir, listen: false });
after(() => app.close());
const call = (/** @type {any} */ r) => fakeRequest(app.handle, { host: `127.0.0.1:${PORT}`, ...r });

test('GET /api/settings/disk answers what the data folder takes and what its disk has free, and nothing else', async () => {
  writeFileSync(join(dir, 'known-size'), Buffer.alloc(300_000, 7));
  const r = await call({ path: '/api/settings/disk' });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(Object.keys(r.json).sort(), ['free', 'partial', 'used']);
  assert.ok(r.json.used >= 300_000, `used: ${r.json.used}`);
  assert.ok(r.json.used <= folderSize(dir).bytes, 'no more than the folder holds now');
  assert.ok(Number.isSafeInteger(r.json.free) && r.json.free > 0, `free: ${r.json.free}`);
  assert.equal(r.json.partial, false);
});

test('close stops a measure of its data folder still running, so shutting down doesn’t wait for it', async (t) => {
  const other = tempDir('pb-disk-route-close-');
  const closing = await start({ port: PORT + 1, dataDir: other, fresh: true, demo: false, quiet: true, claudeHome: other, listen: false });
  const terminate = t.mock.method(Worker.prototype, 'terminate');
  // A worker that never answers, as on a folder too big to count soon; it ends by itself after 3 seconds, not answering.
  const measuring = inWorker(other, 10_000, { script: new URL('data:text/javascript,setTimeout(() => {}, 3000)') });
  const stopped = assert.rejects(measuring, { status: 503, message: /^Postbox is closing, so it stopped measuring the data folder\./ });
  await closing.close();
  assert.equal(terminate.mock.callCount(), 1, 'close stopped the worker');
  await stopped;
});

/**
 * A Postbox of its own, whose next GET /api/settings/disk shares a measure run by `script` in place of the real walk:
 * an ask within a minute of another shares its measure (server/disk-use.mjs). It closes as the test ends, passed or not.
 * @param {import('node:test').TestContext} t @param {number} port @param {string} script  the worker’s source
 */
async function sharingMeasure(t, port, script) {
  const data = tempDir('pb-disk-route-share-');
  const app = await start({ port, dataDir: data, fresh: true, demo: false, quiet: true, claudeHome: data, listen: false });
  /** @type {Promise<void> | undefined} */
  let closed;
  const close = () => (closed ??= app.close());
  t.after(close);
  const statfs = async () => ({ bsize: 4096, bavail: 1000 });
  const measured = diskUse(data, { statfs, measure: (dir, ms) => inWorker(dir, ms, { script: new URL(`data:text/javascript,${script}`) }) });
  const ask = () => fakeRequest(app.handle, { host: `127.0.0.1:${port}`, path: '/api/settings/disk' });
  return { close, measured, ask };
}

test('a measure stopped as Postbox closes is answered 503 and isn’t logged as a failure', async (t) => {
  // A walk that takes 3 seconds, as on a big folder, then answers nothing.
  const { close, measured, ask } = await sharingMeasure(t, PORT + 2, 'setTimeout(() => {}, 3000)');
  const cut = measured.catch((/** @type {any} */ e) => e);
  const asked = ask();
  await delay(100); // the ask is waiting on the shared walk: had it come after the stop, it would walk anew and answer 200
  await close();
  const r = await asked;
  assert.equal(r.status, 503, r.text);
  assert.match(r.json.error, /^Postbox is closing, so it stopped measuring the data folder\./);
  assert.equal((await cut)?.status, 503);
});

test('a measure whose worker stops by itself while Postbox runs is still logged as a failure', async (t) => {
  const { measured, ask } = await sharingMeasure(t, PORT + 3, 'setTimeout(() => process.exit(3), 300)');
  const failed = assert.rejects(measured, /^Error: The worker measuring the data folder stopped \(exit code 3\)\.$/);
  allowServerLog(/^Postbox couldn’t answer GET \/api\/settings\/disk: Error: The worker measuring the data folder stopped \(exit code 3\)\./);
  const r = await ask();
  assert.equal(r.status, 500, r.text);
  await failed;
});
