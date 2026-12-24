// The design’s security rules for a file that moves between Postbox and a host (#2592;
// designs/architecture/child-sessions.md, “On another computer”), and what a transfer that fails leaves: how each end
// hashes, the bound on what comes in and the room it needs, and a host that’s away. Moved out of
// remote-transfer.test.mjs, which has the rest.

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { hashesHeld, putChunk, RESERVE_BYTES, received, sweepTransfers } from '../../server/remote/host/daemon-transfer.mjs';
import { receiveFile, sendFile } from '../../server/remote/transfers.mjs';
import { parseLine } from '../../shared/remote-protocol.mjs';
import { CHUNK_BYTES } from '../../shared/remote-protocol-transfer.mjs';
import { file, standInHost as host, offered, sum } from '../remote-stand-in-host.mjs';

test('#2592 a host that’s away doesn’t count against a transfer; one connected that answers nothing fails in time', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 10);
  // Away for six times the stall window, then back: the file still goes.
  const back = Date.now() + 600;
  const away = {
    ...h.hosts,
    ensureWelcome: async () =>
      Date.now() < back ? Promise.reject(Object.assign(new Error('ssh: connect to host dev-box: Connection refused'), { name: 'SshFailure' })) : {},
  };
  const sa = await sendFile(away, 'h1', a, { stallMs: 100, againMs: 5 });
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

test('#2592 Postbox starts a file over with a host that lost what it held, twice at most', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 3 * CHUNK_BYTES);
  let losses = 0;
  const send = h.l.send.bind(h.l);
  h.l.send = (/** @type {any} */ m) => {
    // Before each third chunk, the host loses what it held, as when its daemon restarts.
    if (m.type === 'file-put' && m.offset === 2 * CHUNK_BYTES && m.base64 && losses < (h.l.lossesAllowed ?? 2)) {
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
  await assert.rejects(
    sendFile(h.hosts, 'h1', a, { againMs: 1 }),
    /lost what it held of the file 3 times/,
    'one that loses it every time fails on the third, as the design says, at once',
  );
});

test('#2592 no file larger than 4 GiB moves, either way', () => {
  const transfer = crypto.randomUUID();
  const over = 4 * 1024 ** 3 + 1;
  const ok = (/** @type {string} */ ch, /** @type {any} */ m) => parseLine(/** @type {any} */ (ch), JSON.stringify(m)).ok;
  assert.equal(ok('postbox-to-daemon', { type: 'file-put', transfer, offset: 0, size: 4 * 1024 ** 3, base64: 'YQ==' }), true);
  assert.equal(ok('postbox-to-daemon', { type: 'file-put', transfer, offset: 0, size: over, base64: 'YQ==' }), false);
  assert.equal(ok('daemon-to-postbox', { type: 'file-chunk', transfer, offset: over, base64: 'YQ==' }), false);
});

test('#2592 an empty file whose only put is lost still goes: its probe is its last put, with its hash', async (t) => {
  const h = await host(t);
  h.drop(0); // the first message Postbox sends is lost
  const sent = await sendFile(h.hosts, 'h1', file(h.home, 'e.bin', 0), { againMs: 1 });
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  assert.equal(readFileSync(/** @type {string} */ (await received(dmn, sent.transfer))).length, 0);
});

test('#2592 two puts of one chunk from two connections at once write and hash it once', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const whole = randomBytes(CHUNK_BYTES + 3);
  const transfer = crypto.randomUUID();
  const conn = () => {
    const lines = /** @type {any[]} */ ([]);
    return { lines, c: /** @type {any} */ ({ closed: false, output: { write: (/** @type {string} */ s) => lines.push(JSON.parse(s)) } }) };
  };
  const [a, b] = [conn(), conn()];
  const first = { transfer, offset: 0, size: whole.length, base64: whole.subarray(0, CHUNK_BYTES).toString('base64') };
  await putChunk(dmn, a.c, first);
  const last = { transfer, offset: CHUNK_BYTES, size: whole.length, base64: whole.subarray(CHUNK_BYTES).toString('base64'), sha256: sum(whole) };
  // The old connection’s put still writing as the new one’s comes, after a reconnect.
  await Promise.all([putChunk(dmn, a.c, last), putChunk(dmn, b.c, last)]);
  assert.deepEqual(
    [...a.lines, ...b.lines].filter((m) => m.type === 'file-gone'),
    [],
  );
  assert.deepEqual(readFileSync(/** @type {string} */ (await received(dmn, transfer))), whole);
});

test('#2592 a file coming here counts what other files coming still have to write, and none past 4 GiB is taken', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const [a, b] = [await offered(dmn, file(h.home, 'a.bin', 2 * CHUNK_BYTES)), await offered(dmn, file(h.home, 'b.bin', 2 * CHUNK_BYTES))];
  // Room for either alone, with the 1 GiB kept, and not for both.
  const statfs = async () => ({ bsize: 1, bavail: 1024 ** 3 + 3 * CHUNK_BYTES });
  Object.assign(h.l, { slow: 1, slowMs: 200 });
  const first = receiveFile(h.hosts, 'h1', a, join(h.home, 'a.out'), { statfs });
  await new Promise((ok) => setTimeout(ok, 20));
  await assert.rejects(receiveFile(h.hosts, 'h1', b, join(h.home, 'b.out'), { statfs }), /room/);
  await first;
  await assert.rejects(receiveFile(h.hosts, 'h1', { ...a, size: 4 * 1024 ** 3 + 1 }, join(h.home, 'c.out')), /larger than 4 GiB/);
});

test('#2592 two files coming at once count only what each other still has to write at each check', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const mb = 1024 ** 2;
  const [a, b] = [await offered(dmn, file(h.home, 'a.bin', 17 * mb)), await offered(dmn, file(h.home, 'b.bin', 17 * mb))];
  const [ta, tb] = [join(h.home, 'a.out'), join(h.home, 'b.out')];
  // Free space falls as each writes. Both fit, with 6 MB to spare, but not if one counts the other’s share in full
  // after free space has already dropped by what it wrote.
  const onDisk = (/** @type {string} */ f) => (existsSync(f) ? statSync(f).size : 0);
  const statfs = async () => ({ bsize: 1, bavail: 1024 ** 3 + 40 * mb - onDisk(ta) - onDisk(tb) });
  await Promise.all([receiveFile(h.hosts, 'h1', a, ta, { statfs }), receiveFile(h.hosts, 'h1', b, tb, { statfs })]);
  assert.equal(onDisk(ta) + onDisk(tb), 34 * mb);
});

test('#2592 the hash kept for a transfer goes with it when it’s swept', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 60_000 } });
  const c = /** @type {any} */ ({ closed: false, output: { write: () => true } });
  const transfer = crypto.randomUUID();
  await putChunk(dmn, c, { transfer, offset: 0, size: 10, base64: 'YWJj' });
  assert.equal(hashesHeld(dmn), 1);
  const old = (Date.now() - 120_000) / 1000;
  for (const n of readdirSync(h.p.transfers)) utimesSync(join(h.p.transfers, n), old, old);
  const rec = join(h.p.transfers, `${transfer}.json`);
  writeFileSync(rec, JSON.stringify({ ...JSON.parse(readFileSync(rec, 'utf8')), at: Date.now() - 120_000 }));
  await sweepTransfers(dmn);
  assert.equal(hashesHeld(dmn), 0);
});
