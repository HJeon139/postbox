// A file that moves between Postbox and a host is written and recorded through no link (#2592;
// designs/architecture/child-sessions.md, “On another computer”, the security rules): neither end writes over, changes
// or removes what a link points at, or a file that was there before.

import assert from 'node:assert/strict';
import { readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { offer } from '../../server/remote/host/daemon-transfer.mjs';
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
