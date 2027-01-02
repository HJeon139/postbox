// GET /api/settings/disk (#2230): what Settings › Backends says of the disk, through the server’s own request handler,
// as it is at boot (start({ listen: false })).

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { inWorker } from '../server/disk-use.mjs';
import { folderSize } from '../server/folder-size.mjs';
import { fakeRequest } from './fake-http.mjs';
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
  const stopped = assert.rejects(measuring, /^Error: The worker measuring the data folder stopped \(exit code \d\)\.$/);
  await closing.close();
  assert.equal(terminate.mock.callCount(), 1, 'close stopped the worker');
  await stopped;
});
