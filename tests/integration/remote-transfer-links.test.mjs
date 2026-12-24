// A file that moves between Postbox and a host is written and recorded through no link (#2592;
// designs/architecture/child-sessions.md, “On another computer”, the security rules): neither end writes over, changes
// or removes what a link points at, or a file that was there before.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { offer, putChunk } from '../../server/remote/host/daemon-transfer.mjs';
import { receiveFile } from '../../server/remote/transfers.mjs';
import { file, standInHost as host, offered } from '../remote-stand-in-host.mjs';

test('#2592 a file that comes from a host is written as a new file, never through a link or over one that’s there', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const target = join(h.home, 'precious.txt');
  writeFileSync(target, 'keep me\n');
  const link = join(h.home, 'to-precious');
  symlinkSync(target, link);
  await assert.rejects(receiveFile(h.hosts, 'h1', await offered(dmn, file(h.home, 'a.bin', 10)), link));
  assert.equal(readFileSync(target, 'utf8'), 'keep me\n', 'what the link points at is untouched');
  assert.ok(statSync(link), 'and the link is still there');
  await assert.rejects(receiveFile(h.hosts, 'h1', await offered(dmn, file(h.home, 'b.bin', 10)), target));
  assert.equal(readFileSync(target, 'utf8'), 'keep me\n', 'a file that was there is neither written over nor removed');
});

test('#2592 a file the host records to send is never one a link points at, nor is that file’s mode changed', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const target = join(h.home, 'secret.txt');
  writeFileSync(target, 'secret\n', { mode: 0o644 });
  const link = join(h.home, 'bundle');
  symlinkSync(target, link);
  await assert.rejects(offer(dmn, link, { size: 7, sha256: 'a'.repeat(64) }), /isn’t a file/);
  assert.equal(statSync(target).mode & 0o777, 0o644);
});

/** Fails if `p` hasn’t settled in `ms`. @param {Promise<unknown>} p @param {number} ms */
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`still going after ${ms} ms`)), ms))]);

test('#2592 the host records to send only a file of its own: not a hard link, a folder or a pipe, which stay as they are', async (t) => {
  const h = await host(t);
  const dmn = /** @type {any} */ ({ p: h.p, settings: { logRetention: 86_400_000 } });
  const target = join(h.home, 'outside.sh');
  writeFileSync(target, 'abcdefg', { mode: 0o755 });
  const hard = join(h.home, 'bundle-hl');
  linkSync(target, hard);
  await assert.rejects(offer(dmn, hard, { size: 7, sha256: 'a'.repeat(64) }), /isn’t a file/);
  assert.equal(statSync(target).mode & 0o777, 0o755, 'the file it shares is left as it was');
  const short = join(h.home, 'short.bin');
  writeFileSync(short, 'abcdefg');
  await assert.rejects(offer(dmn, short, { size: 10, sha256: 'a'.repeat(64) }), /isn’t a file/);
  assert.equal(readFileSync(short, 'utf8'), 'abcdefg', 'a file of another size than given stays where it is');
  const dir = join(h.home, 'a-folder');
  mkdirSync(dir);
  await assert.rejects(within(offer(dmn, dir, { size: 64, sha256: 'a'.repeat(64) }), 3000), /isn’t a file/);
  const pipe = join(h.home, 'a-pipe');
  execFileSync('mkfifo', [pipe]);
  await assert.rejects(within(offer(dmn, pipe, { size: 0, sha256: 'a'.repeat(64) }), 3000), /isn’t a file/);
  const moved = existsSync(h.p.transfers) ? readdirSync(h.p.transfers).filter((n) => !n.endsWith('.json')) : [];
  assert.deepEqual(moved, [], 'none of them was moved in');
  // And a transfer after them begins as ever.
  const lines = /** @type {any[]} */ ([]);
  const c = /** @type {any} */ ({ closed: false, output: { write: (/** @type {string} */ s) => lines.push(JSON.parse(s)) } });
  await putChunk(dmn, c, { transfer: crypto.randomUUID(), offset: 0, size: 6, base64: 'YWJj' });
  assert.equal(lines.at(-1).type, 'file-took');
});
