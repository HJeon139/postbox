// #2581, round 13, the code-quality review’s P1 3: a typed copy, and a check of one, read a picture in chunks, so a
// file of any size (a review file may be 100 MiB; one past what a turn carries goes only as a file to open) takes a
// chunk of memory, not the file’s size. A copy whose rename fails leaves no temporary file.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import * as bytes from '../server/review-picture-bytes.mjs';
import * as files from '../server/review-picture-files.mjs';
import { room, sized } from './review-pictures-room.mjs';

const BIG = 12 * 1024 * 1024;
/** The chunk a read takes, read through the namespace so a build without it fails by assertion. */
const CHUNK = /** @type {any} */ (bytes).CHUNK ?? 256 * 1024;
const fit = (/** @type {any} */ f) =>
  files.fitWithin(f.rt.store, f.t.id, f.item(), files.picturesOf(f.rt.assets, f.t.id, f.item()), { count: 8, bytes: 2_621_440 }, { files: true });
const typedOf = (/** @type {any} */ f) => join(f.root, 'data', 'reviews', f.t.id, `${f.item().id}.typed`);

/** Runs fn with each Buffer allocation’s size recorded: the largest. @param {() => Promise<any>} fn */
async function largestAlloc(fn) {
  const real = { alloc: Buffer.alloc, allocUnsafe: Buffer.allocUnsafe, allocUnsafeSlow: Buffer.allocUnsafeSlow };
  let most = 0;
  // @ts-expect-error a stand-in that records each size
  for (const k of /** @type {const} */ (['alloc', 'allocUnsafe', 'allocUnsafeSlow']))
    Buffer[k] = (/** @type {number} */ n, /** @type {any[]} */ ...a) => {
      most = Math.max(most, n);
      return real[k].call(Buffer, n, ...a);
    };
  try {
    return { out: await fn(), most };
  } finally {
    Object.assign(Buffer, real);
  }
}

test('#2581 a picture of 12 MiB, past what a turn carries, is copied and checked a chunk at a time', async () => {
  const f = await room({ 'big.png': sized(BIG) }, { promptImages: 'files' });
  await rm(typedOf(f), { recursive: true, force: true });
  const { out, most } = await largestAlloc(() => fit(f));
  const [left] = out.left;
  assert.equal(left.why, 'large', 'past what a model takes, so only its file goes');
  assert.ok(left.path, 'with its file to open');
  assert.ok(most <= CHUNK, `the largest buffer was ${most} bytes, at most a chunk (${CHUNK})`);
  assert.deepEqual(await readFile(left.path), await readFile(join(f.root, 'work', 'figs', 'big.png')), 'the same bytes');
  assert.equal((await stat(left.path)).mode & 0o777, 0o400, 'read-only');
  // Found again, it’s checked a chunk at a time too, and not written again.
  const again = await largestAlloc(() => fit(f));
  assert.equal(again.out.left[0].path, left.path);
  assert.ok(again.most <= CHUNK, `${again.most} bytes`);
});

test('#2581 a copy whose rename fails leaves no file, and is tried again', async () => {
  const f = await room({ 'big.png': sized(BIG) }, { promptImages: 'files' });
  await rm(typedOf(f), { recursive: true, force: true });
  const real = fs.promises.rename;
  fs.promises.rename = async () => {
    throw Object.assign(new Error('EIO'), { code: 'EIO' });
  };
  syncBuiltinESMExports();
  let out;
  try {
    out = await fit(f);
  } finally {
    fs.promises.rename = real;
    syncBuiltinESMExports();
  }
  assert.equal(out.left[0].why, 'unread', 'tried again, not named as all there is');
  const left = await readdir(typedOf(f)).catch(() => []);
  assert.deepEqual(left, [], 'no copy and no temporary file');
  const next = await fit(f);
  assert.equal(dirname(next.left[0].path), typedOf(f), 'the next fit makes it');
});

test('#2581 a source whose bytes aren’t the picture’s publishes no copy at its name', async () => {
  const f = await room({ 'big.png': sized(BIG) }, { promptImages: 'files' });
  await rm(typedOf(f), { recursive: true, force: true });
  // The review’s own file changed in place since it was taken: the same size, other bytes.
  const [p] = files.picturesOf(f.rt.assets, f.t.id, f.item());
  await fs.promises.chmod(p.from, 0o600).catch(() => {});
  const h = await fs.promises.open(p.from, 'r+');
  await h.write(Buffer.from('changed'), 0, 7, 1000);
  await h.close();
  const out = await fit(f);
  assert.equal(out.left[0].path, undefined, 'no file to open');
  assert.deepEqual(await readdir(typedOf(f)).catch(() => []), [], 'nothing at its name, nor a temporary file');
});
