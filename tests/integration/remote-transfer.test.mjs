// A file that moves between Postbox and a host a chunk at a time (#2592; server/remote/transfers.mjs and
// server/remote/host/daemon-transfer.mjs), against a real daemon in this process over a stand-in for the ssh link: it
// moves whole in chunks, one in flight on a link, goes on after a dropped link, and Postbox can read only what the host
// recorded for it.

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { offer, putChunk, RESERVE_BYTES, received, sweepTransfers } from '../../server/remote/host/daemon-transfer.mjs';
import { receiveFile, sendFile } from '../../server/remote/transfers.mjs';
import { parseLine } from '../../shared/remote-protocol.mjs';
import { CHUNK_BYTES } from '../../shared/remote-protocol-transfer.mjs';
import { standInHost as host } from '../remote-stand-in-host.mjs';

/** The SHA-256 of some bytes. @param {Buffer} b */
const sum = (b) => createHash('sha256').update(b).digest('hex');

/** A file recorded on the host for Postbox to read, with the size and hash its maker would give. @param {any} d @param {string} path */
const offered = (d, path) => offer(d, path, { size: readFileSync(path).length, sha256: sum(readFileSync(path)) });

/** A file of `n` random bytes in `dir`. @param {string} dir @param {string} name @param {number} n */
function file(dir, name, n) {
  const path = join(dir, name);
  writeFileSync(path, randomBytes(n));
  return path;
}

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

test('#2592 a host that’s away doesn’t count against a transfer; one connected that answers nothing fails in time', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 10);
  // Away for 20 times the stall window, then back: the file still goes.
  const back = Date.now() + 200;
  const away = {
    ...h.hosts,
    ensureWelcome: async () =>
      Date.now() < back ? Promise.reject(Object.assign(new Error('ssh: connect to host dev-box: Connection refused'), { name: 'SshFailure' })) : {},
  };
  const sa = await sendFile(away, 'h1', a, { stallMs: 10, againMs: 5 });
  assert.equal(sa.size, 10);
  const silent = Object.assign(new EventEmitter(), { connected: true, send: () => true });
  await assert.rejects(sendFile({ ...h.hosts, link: () => silent }, 'h1', a, { stallMs: 30, againMs: 5, answerMs: 10 }), /Nothing moved for 0 min/);
  const old = Object.assign(new EventEmitter(), { connected: true });
  old.send = (/** @type {any} */ m) => {
    setImmediate(() => old.emit('message', { type: 'error', code: 'bad-message', message: `“${m.type}” isn’t a message on this channel; send start.` }));
    return true;
  };
  await assert.rejects(sendFile({ ...h.hosts, link: () => old }, 'h1', a), /older version: update it there/);
});

test('#2592 a running turn’s messages never wait behind a check of a whole file: the hash is kept as chunks come', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const small = await offered(dmn, file(h.home, 'small.bin', 10));
  // A transfer 2 GiB along, as a daemon finds one after a restart: hashing what it holds takes a second or more.
  const big = crypto.randomUUID();
  const have = 2 * 1024 ** 3;
  const fh = await open(join(h.p.transfers, big), 'w', 0o600);
  await fh.truncate(have);
  await fh.close();
  writeFileSync(join(h.p.transfers, `${big}.json`), JSON.stringify({ way: 'in', size: have + 3, sha256: 'a'.repeat(64), whole: false, at: Date.now() }));
  const asked = Date.now();
  h.l.send({ type: 'file-put', transfer: big, offset: have, size: have + 3, sha256: 'a'.repeat(64), base64: 'YWJj' });
  h.l.send({ type: 'file-read', transfer: small.transfer, offset: 0 });
  await new Promise((ok) => h.l.on('message', (m) => m.type === 'file-chunk' && m.transfer === small.transfer && ok(m)));
  const waited = Date.now() - asked;
  assert.ok(waited < 400, `the next message waited ${waited} ms`);
});

test('#2592 a transfer a daemon finds half done after a restart starts over, rather than read what it holds again', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const whole = randomBytes(CHUNK_BYTES + 5);
  const transfer = crypto.randomUUID();
  mkdirSync(h.p.transfers, { recursive: true });
  writeFileSync(join(h.p.transfers, transfer), whole.subarray(0, CHUNK_BYTES));
  writeFileSync(join(h.p.transfers, `${transfer}.json`), JSON.stringify({ way: 'in', size: whole.length, whole: false, at: Date.now() }));
  const answer = () => new Promise((ok) => h.l.once('message', ok));
  const put = (/** @type {number} */ offset, /** @type {Buffer} */ bytes, /** @type {any} */ more = {}) => {
    const next = answer();
    h.l.send({ type: 'file-put', transfer, offset, size: whole.length, base64: bytes.toString('base64'), ...more });
    return next;
  };
  assert.deepEqual(await put(CHUNK_BYTES, whole.subarray(CHUNK_BYTES)), { type: 'file-took', transfer, offset: CHUNK_BYTES, next: 0 });
  assert.equal(readFileSync(join(h.p.transfers, transfer)).length, 0, 'what it held is gone, unread');
  await put(0, whole.subarray(0, CHUNK_BYTES));
  await put(CHUNK_BYTES, whole.subarray(CHUNK_BYTES), { sha256: sum(whole) });
  assert.deepEqual(readFileSync(/** @type {string} */ (await received(dmn, transfer))), whole);
});

test('#2592 a file that comes from a host keeps this computer’s free space, and leaves nothing behind when it fails', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const sent = await offered(dmn, file(h.home, 'big.bin', 2 * CHUNK_BYTES));
  const to = join(h.home, 'back.bin');
  const full = async () => ({ bsize: 4096, bavail: 10 });
  await assert.rejects(receiveFile(h.hosts, 'h1', sent, to, { statfs: full }), /room/);
  assert.equal(existsSync(to), false, 'no file is left when there’s no room');
  const other = await offered(dmn, file(h.home, 'b.bin', 10));
  await assert.rejects(receiveFile(h.hosts, 'h1', { ...other, sha256: '0'.repeat(64) }, to), /SHA-256 differs/);
  assert.equal(existsSync(to), false, 'nor when what came isn’t what the host recorded');
});

test('#2592 what failed transfers leave is swept: old records, bytes with no record, half-written files', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 60_000 } });
  mkdirSync(h.p.transfers, { recursive: true });
  const old = Date.now() - 120_000;
  const [a, b, c] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  writeFileSync(join(h.p.transfers, a), 'x');
  writeFileSync(join(h.p.transfers, `${a}.json`), JSON.stringify({ way: 'in', size: 9, sha256: '0'.repeat(64), whole: false, at: old }));
  writeFileSync(join(h.p.transfers, b), 'no record');
  writeFileSync(join(h.p.transfers, `${c}.json.0.tmp`), '{');
  writeFileSync(join(h.p.transfers, `${c}.bundle.tmp`), 'half a bundle');
  for (const n of readdirSync(h.p.transfers)) utimesSync(join(h.p.transfers, n), old / 1000, old / 1000);
  const fresh = await offered(dmn, file(h.home, 'fresh.bin', 3));
  await sweepTransfers(dmn);
  assert.deepEqual(readdirSync(h.p.transfers).sort(), [fresh.transfer, `${fresh.transfer}.json`].sort());
});

test('#2592 a record whose bytes are gone starts its transfer over, and a send that fails tells the host to drop it', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 10);
  const sa = await sendFile(h.hosts, 'h1', a);
  const rec = JSON.parse(readFileSync(join(h.p.transfers, `${sa.transfer}.json`), 'utf8'));
  writeFileSync(join(h.p.transfers, `${sa.transfer}.json`), JSON.stringify({ ...rec, whole: false }));
  rmSync(join(h.p.transfers, sa.transfer));
  const put = { type: 'file-put', ...sa, offset: 0, base64: readFileSync(a).toString('base64') };
  const answer = new Promise((ok) => h.l.on('message', (m) => m.transfer === sa.transfer && ok(m)));
  h.l.send(put);
  assert.deepEqual(await answer, { type: 'file-took', transfer: sa.transfer, offset: 0, next: 10 });
  let ends = 0;
  // Connected, and answering nothing: the send fails in time.
  const silent = Object.assign(new EventEmitter(), { connected: true, send: (/** @type {any} */ m) => (ends += Number(m.type === 'file-end')) > -1 });
  await assert.rejects(sendFile({ ...h.hosts, link: () => silent }, 'h1', a, { stallMs: 10, againMs: 2, answerMs: 5 }), /Nothing moved/);
  assert.equal(ends, 1, 'the host is told to drop what it has of it');
});

test('#2592 a new transfer counts what others still have to write, and a host that can’t say its free space takes none', async (t) => {
  const h = await host(t);
  const lines = /** @type {any[]} */ ([]);
  const c = /** @type {any} */ ({ closed: false, output: { write: (/** @type {string} */ s) => lines.push(JSON.parse(s)) } });
  let free = RESERVE_BYTES + 100;
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 }, statfs: async () => ({ bsize: 1, bavail: free }) });
  const put = (/** @type {number} */ size) => ({ transfer: crypto.randomUUID(), offset: 0, size, sha256: '0'.repeat(64), base64: 'YQ==' });
  await putChunk(dmn, c, put(80));
  assert.equal(lines.at(-1).type, 'file-took', 'the first fits');
  free -= 1;
  await putChunk(dmn, c, put(50));
  assert.match(lines.at(-1).why ?? '', /too little/, 'the second doesn’t, with the first’s 79 bytes still to come');
  dmn.statfs = async () => Promise.reject(new Error('ENOSYS'));
  await putChunk(dmn, c, put(1));
  assert.match(lines.at(-1).why ?? '', /couldn’t read how much room/);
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
  await assert.rejects(Promise.race([sending, late]), /Nothing moved/);
});

test('#2592 a whole file is found only by a transfer’s id, never a path', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  writeFileSync(join(h.home, 'x.json'), JSON.stringify({ way: 'in', whole: true }));
  writeFileSync(join(h.home, 'x'), 'not a transfer');
  assert.equal(await received(dmn, '../../x'), null);
});

test('#2592 the sender hashes as it sends: only the last chunk carries the file’s SHA-256, and a wrong one is refused', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 2 * CHUNK_BYTES + 1);
  await sendFile(h.hosts, 'h1', a);
  const puts = h.l.sent.filter((m) => m.type === 'file-put');
  assert.deepEqual(
    puts.map((m) => Boolean(m.sha256)),
    [false, false, true],
  );
  assert.equal(puts.at(-1).sha256, createHash('sha256').update(readFileSync(a)).digest('hex'));
  const lines = /** @type {any[]} */ ([]);
  const c = /** @type {any} */ ({ closed: false, output: { write: (/** @type {string} */ s) => lines.push(JSON.parse(s)) } });
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  await putChunk(dmn, c, { transfer: crypto.randomUUID(), offset: 0, size: 3, sha256: '0'.repeat(64), base64: 'YWJj' });
  assert.match(lines.at(-1).why ?? '', /SHA-256 differs/);
});

test('#2592 Postbox starts a file over with a host that lost what it held, a few times at most', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 3 * CHUNK_BYTES);
  let losses = 0;
  const send = h.l.send.bind(h.l);
  h.l.send = (/** @type {any} */ m) => {
    // Before each third chunk, the host loses what it held, as when its daemon restarts.
    if (m.type === 'file-put' && m.offset === 2 * CHUNK_BYTES && m.base64 && losses < (h.l.lossesAllowed ?? 1)) {
      losses++;
      writeFileSync(join(h.p.transfers, m.transfer), '');
    }
    return send(m);
  };
  const sa = await sendFile(h.hosts, 'h1', a, { againMs: 1 });
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  assert.deepEqual(readFileSync(/** @type {string} */ (await received(dmn, sa.transfer))), readFileSync(a));
  losses = 0;
  h.l.lossesAllowed = 100;
  await assert.rejects(sendFile(h.hosts, 'h1', a, { againMs: 1, stallMs: 50 }), /Nothing moved/, 'one that loses it every time fails in time');
});

test('#2592 no file larger than 4 GiB moves, either way', () => {
  const transfer = crypto.randomUUID();
  const over = 4 * 1024 ** 3 + 1;
  const ok = (/** @type {string} */ ch, /** @type {any} */ m) => parseLine(/** @type {any} */ (ch), JSON.stringify(m)).ok;
  assert.equal(ok('postbox-to-daemon', { type: 'file-put', transfer, offset: 0, size: 4 * 1024 ** 3, base64: 'YQ==' }), true);
  assert.equal(ok('postbox-to-daemon', { type: 'file-put', transfer, offset: 0, size: over, base64: 'YQ==' }), false);
  assert.equal(ok('daemon-to-postbox', { type: 'file-chunk', transfer, offset: over, base64: 'YQ==' }), false);
});
