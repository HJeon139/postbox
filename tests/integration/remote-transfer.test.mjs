// A file that moves between Postbox and a host a chunk at a time (#2592; server/remote/transfers.mjs and
// server/remote/host/daemon-transfer.mjs), against a real daemon in this process over a stand-in for the ssh link: it
// moves whole in chunks, one in flight on a link, goes on after a dropped link, and Postbox can read only what the host
// recorded for it.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { received } from '../../server/remote/host/daemon-transfer.mjs';
import { receiveFile, sendFile } from '../../server/remote/transfers.mjs';
import { parseLine } from '../../shared/remote-protocol.mjs';
import { CHUNK_BYTES } from '../../shared/remote-protocol-transfer.mjs';
import { file, standInHost as host, offered, sum } from '../remote-stand-in-host.mjs';

test('#2592 a file goes to a host in 256 KiB chunks, one in flight on the link though two go at once', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 2 * CHUNK_BYTES + 100);
  const b = file(h.home, 'b.bin', CHUNK_BYTES + 1);
  const [sa, sb] = await Promise.all([sendFile(h.hosts, 'h1', a), sendFile(h.hosts, 'h1', b)]);
  assert.equal(h.l.most, 1, 'never two chunks waiting for their answers');
  assert.equal(h.l.sent.filter((m) => m.type === 'file-put').length, 5);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  assert.deepEqual(readFileSync(/** @type {string} */ (await received(dmn, sa.transfer))), readFileSync(a));
  assert.deepEqual(readFileSync(/** @type {string} */ (await received(dmn, sb.transfer))), readFileSync(b));
  assert.equal(sa.sha256, sum(readFileSync(a)));
  assert.equal(h.needs.size, 0, 'the host is let go of once they’re there');
});

test('#2592 a link that drops mid-file goes on from where the host stands, and an empty file goes too', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 3 * CHUNK_BYTES);
  h.drop(1);
  const sa = await sendFile(h.hosts, 'h1', a, { againMs: 1 });
  const puts = h.l.sent.filter((m) => m.type === 'file-put' && m.base64).map((m) => m.offset);
  assert.deepEqual(puts, [0, CHUNK_BYTES, 2 * CHUNK_BYTES], 'the lost chunk went again, and none twice');
  assert.ok(
    h.l.sent.some((m) => m.type === 'file-put' && !m.base64),
    'once Postbox had asked where it stood',
  );
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  assert.deepEqual(readFileSync(/** @type {string} */ (await received(dmn, sa.transfer))), readFileSync(a));
  h.mute(1);
  const sb = await sendFile(h.hosts, 'h1', a, { againMs: 1, answerMs: 100 });
  assert.deepEqual(readFileSync(/** @type {string} */ (await received(dmn, sb.transfer))), readFileSync(a), 'an answer lost after the chunk was written');
  const empty = await sendFile(h.hosts, 'h1', file(h.home, 'e.bin', 0));
  assert.equal(readFileSync(/** @type {string} */ (await received(dmn, empty.transfer))).length, 0);
});

test('#2592 a file the host recorded comes back whole, in chunks, and the host deletes its copy after', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const src = file(h.home, 'bundle.bin', 2 * CHUNK_BYTES + 7);
  const want = readFileSync(src);
  const sent = await offered(dmn, src);
  const to = join(h.home, 'back.bin');
  h.drop(1);
  await receiveFile(h.hosts, 'h1', sent, to, { againMs: 1 });
  assert.deepEqual(readFileSync(to), want);
  assert.equal(h.l.most, 1);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.deepEqual(readdirSync(h.p.transfers), [], 'file-end took the host’s copy away');
});

test('#2592 Postbox reads only what the host recorded for it, and a file that came wrong is refused', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 10);
  const sa = await sendFile(h.hosts, 'h1', a);
  await assert.rejects(receiveFile(h.hosts, 'h1', sa, join(h.home, 'x.bin')), /no such file to send/, 'a file Postbox sent isn’t one to read back');
  const wrong = { transfer: sa.transfer.replace(/.$/, sa.transfer.endsWith('0') ? '1' : '0'), size: 10, sha256: '0'.repeat(64) };
  await assert.rejects(receiveFile(h.hosts, 'h1', wrong, join(h.home, 'y.bin')), /no such file to send/);
  const lie = { type: 'file-put', transfer: crypto.randomUUID(), offset: 0, size: 3, sha256: '0'.repeat(64), base64: 'YWJj' };
  h.l.send(lie);
  const gone = await new Promise((ok) => h.l.on('message', (m) => m.type === 'file-gone' && m.transfer === lie.transfer && ok(m)));
  assert.match(gone.why, /SHA-256 differs/);
  assert.equal(readdirSync(h.p.transfers).filter((n) => n.startsWith(lie.transfer)).length, 0, 'and nothing of it is kept');
});

test('#2592 the messages are checked at the boundary: no path, no chunk past its size or over 256 KiB', () => {
  const id = crypto.randomUUID();
  const put = { transfer: id, offset: 0, size: 3, sha256: 'a'.repeat(64), base64: 'YWJj' };
  const ok = (/** @type {string} */ type, /** @type {any} */ body, /** @type {string} */ ch = 'postbox-to-daemon') =>
    parseLine(/** @type {any} */ (ch), JSON.stringify({ type, ...body })).ok;
  assert.equal(ok('file-put', put), true);
  assert.equal(ok('file-put', { ...put, transfer: '../x' }), false);
  assert.equal(ok('file-put', { ...put, offset: 1 }), false, 'past its size');
  assert.equal(ok('file-put', { ...put, base64: 'YWJ' }), false, 'unpadded');
  assert.equal(ok('file-put', { ...put, size: 2 * CHUNK_BYTES, base64: Buffer.alloc(CHUNK_BYTES + 1).toString('base64') }), false, 'over a chunk');
  assert.equal(ok('file-read', { transfer: id, offset: 0, path: '/etc/passwd' }), false);
  assert.equal(ok('file-chunk', { transfer: id, offset: 0, base64: 'YWJj' }, 'daemon-to-postbox'), true);
  assert.equal(ok('file-gone', { transfer: id, why: '' }, 'daemon-to-postbox'), false);
});

test('#2592 an answer that comes late never puts a second chunk in flight, either way, nor fails the next one', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 3 * CHUNK_BYTES);
  Object.assign(h.l, { slow: 2, slowMs: 120 });
  const sa = await sendFile(h.hosts, 'h1', a, { againMs: 1, answerMs: 40 });
  assert.equal(h.l.mostBig, 1, 'one chunk of bytes in flight while the late answer was on its way');
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  assert.deepEqual(readFileSync(/** @type {string} */ (await received(dmn, sa.transfer))), readFileSync(a));
  const back = await offered(dmn, file(h.home, 'b.bin', 3 * CHUNK_BYTES));
  h.l.mostBig = 0;
  Object.assign(h.l, { slow: 2, slowMs: 120 });
  const to = join(h.home, 'back.bin');
  await receiveFile(h.hosts, 'h1', back, to, { againMs: 1, answerMs: 40 });
  assert.equal(h.l.mostBig, 1);
  assert.equal(readFileSync(to).length, 3 * CHUNK_BYTES);
});

test('#2592 only bytes the host hadn’t held before count as moving: one that swings back and forth fails in time', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 2 * CHUNK_BYTES);
  const swing = Object.assign(new EventEmitter(), { connected: true, n: 0 });
  swing.send = (/** @type {any} */ m) => {
    const next = swing.n++ % 2 ? 0 : CHUNK_BYTES;
    if (m.type === 'file-put') setImmediate(() => swing.emit('message', { type: 'file-took', transfer: m.transfer, offset: m.offset, next }));
    return true;
  };
  const sending = sendFile({ ...h.hosts, link: () => swing }, 'h1', a, { stallMs: 50, againMs: 1 });
  const late = new Promise((_, no) => setTimeout(() => no(new Error('still going after 3 s')), 3000).unref());
  await assert.rejects(Promise.race([sending, late]), /Nothing moved|lost what it held/);
});

test('#2592 a whole file is found only by a transfer’s id, never a path', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  writeFileSync(join(h.home, 'x.json'), JSON.stringify({ way: 'in', whole: true }));
  writeFileSync(join(h.home, 'x'), 'not a transfer');
  assert.equal(await received(dmn, '../../x'), null);
});

test('#2592 a chunk whose answer is late keeps the link until it’s answered: another file’s chunk waits behind it', async (t) => {
  const h = await host(t);
  const [a, b] = [file(h.home, 'a.bin', 2 * CHUNK_BYTES), file(h.home, 'b.bin', 2 * CHUNK_BYTES)];
  Object.assign(h.l, { slow: 1, slowMs: 300 }); // the first answer comes after the ask has timed out
  const pace = { answerMs: 50, againMs: 5 };
  await Promise.all([sendFile(h.hosts, 'h1', a, pace), sendFile(h.hosts, 'h1', b, pace)]);
  assert.equal(h.l.mostBig, 1, 'one chunk in flight on the link at a time');
});
