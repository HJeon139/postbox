// What each end of a moving file holds the other to (#2592; designs/architecture/child-sessions.md, “On another
// computer”): a transfer keeps the size it began with, the last chunk brings the hash, a file coming here stops at its
// size, and a host counts only what transfers under way still have to write.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { putChunk, RESERVE_BYTES } from '../../server/remote/host/daemon-transfer.mjs';
import { receiveFile } from '../../server/remote/transfers.mjs';
import { file, standInHost as host, offered } from '../remote-stand-in-host.mjs';

/** A connection that keeps what the daemon answers. */
function conn() {
  const lines = /** @type {any[]} */ ([]);
  const c = /** @type {any} */ ({ closed: false, output: { write: (/** @type {string} */ s) => lines.push(JSON.parse(s)) } });
  return { c, lines };
}

test('#2592 a transfer keeps the size it began with, and its last chunk must bring the file’s hash', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const { c, lines } = conn();
  const transfer = crypto.randomUUID();
  await putChunk(dmn, c, { transfer, offset: 0, size: 6, base64: 'YWJj' });
  assert.equal(lines.at(-1).next, 3);
  await putChunk(dmn, c, { transfer, offset: 3, size: 7, base64: 'ZGVm' });
  assert.match(lines.at(-1).why ?? '', /isn’t the file this transfer began as/);
  const other = crypto.randomUUID();
  await putChunk(dmn, c, { transfer: other, offset: 0, size: 3, base64: 'YWJj' });
  assert.match(lines.at(-1).why ?? '', /came without the file’s SHA-256/);
});

test('#2592 a host counts what a transfer under way still has to write, not the size it began with', async (t) => {
  const h = await host(t);
  const { c, lines } = conn();
  // One under way, 3 of its 6 bytes written; room for a new one of 4 bytes only beside its 3 still to come.
  const free = RESERVE_BYTES + 4 + 3;
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 }, statfs: async () => ({ bsize: 1, bavail: free }) });
  await putChunk(dmn, c, { transfer: crypto.randomUUID(), offset: 0, size: 6, base64: 'YWJj' });
  assert.equal(lines.at(-1).next, 3);
  await putChunk(dmn, c, { transfer: crypto.randomUUID(), offset: 0, size: 4, base64: 'YWJj' });
  assert.equal(lines.at(-1).type, 'file-took', JSON.stringify(lines.at(-1)));
});

test('#2592 a file coming here stops at the size it was recorded with, whatever the host sends', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const sent = await offered(dmn, file(h.home, 'a.bin', 10));
  await assert.rejects(receiveFile(h.hosts, 'h1', { ...sent, size: 9 }, join(h.home, 'a.out')), /another part of the file/);
});

test('#2592 two transfers that begin at once on a host each count the other: room for one is room for one', async (t) => {
  const h = await host(t);
  const { c, lines } = conn();
  const free = RESERVE_BYTES + 6;
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 }, statfs: async () => ({ bsize: 1, bavail: free }) });
  await Promise.all([1, 2].map(() => putChunk(dmn, c, { transfer: crypto.randomUUID(), offset: 0, size: 6, base64: 'YWJj' })));
  assert.deepEqual(lines.map((l) => l.type).sort(), ['file-gone', 'file-took']);
});
