// A typed copy’s bytes are read and hashed once while its file is unchanged (#2581 round 12,
// server/review-picture-bytes.mjs, hasBytes): an owing agent’s every turn start, and every read that gives paths,
// checked a large picture’s copy in full again. A file changed since it was checked is read again, even with its
// modification time set back, and so is one checked within the clock’s tick of its last change (SETTLED_MS).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { verifiedFile } from '../server/review-picture-bytes.mjs';
import { room, sized } from './review-pictures-room.mjs';
import { tempDir } from './temp-dirs.mjs';

/** Longer than the time a check waits for a file’s last change to settle (review-picture-bytes.mjs, SETTLED_MS). */
const SETTLED = 120;

/** Counts the bytes read through fs.promises.open from one path while fn runs. @param {string} path @param {() => Promise<any>} fn */
async function bytesRead(path, fn) {
  const real = fs.promises.open;
  let bytes = 0;
  fs.promises.open = /** @type {any} */ (
    async (/** @type {any} */ file, /** @type {any[]} */ ...a) => {
      const h = await real(file, ...a);
      if (file !== path) return h;
      const read = h.read.bind(h);
      h.read = /** @type {any} */ (
        async (/** @type {any[]} */ ...r) => {
          const got = await read(...r);
          bytes += got.bytesRead;
          return got;
        }
      );
      return h;
    }
  );
  syncBuiltinESMExports();
  try {
    await fn();
    return bytes;
  } finally {
    fs.promises.open = real;
    syncBuiltinESMExports();
  }
}

/** A room whose reviewer opens pictures as files, with one large picture, and the copy its first turn was given. */
async function large() {
  const f = await room({ 'chart.png': sized(2_000_000) }, { promptImages: 'files' });
  return { f, pic: f.asked().message.pictures.given[0] };
}

test('an owing agent’s later turn starts read no unchanged copy again, for its grant or its fitting', async () => {
  const { f, pic } = await large();
  // Its first check came as it was written, too soon to keep; one once it has settled is kept.
  await sleep(SETTLED);
  f.rt.sessions.update(f.sb.id, { reviewPictures: {} });
  await f.during('beta', async () => {});
  for (let i = 0; i < 3; i++) {
    f.rt.sessions.update(f.sb.id, { reviewPictures: {} });
    const read = await bytesRead(pic.path, () => f.during('beta', async () => {}));
    assert.equal(read, 0, `turn ${i + 1} after the first read ${read} bytes of a copy checked before`);
    assert.deepEqual(
      f
        .turnsOf('beta')
        .at(-1)
        .message.pictures.given.map((/** @type {any} */ p) => p.name),
      ['chart.png'],
    );
    assert.ok(f.turnsOf('beta').at(-1).ctx.readFiles.includes(pic.path));
  }
});

test('a copy changed in place since it was checked is read again and made anew, even with its modification time set back', async () => {
  const { f, pic } = await large();
  // A whole second, which utimes sets exactly; the turn after checks the copy as it is with it.
  const at = Math.floor(Date.now() / 1000) - 60;
  fs.utimesSync(pic.path, at, at);
  await sleep(SETTLED);
  f.rt.sessions.update(f.sb.id, { reviewPictures: {} });
  await f.during('beta', async () => {});
  const was = fs.statSync(pic.path);
  assert.equal(was.mtimeMs, at * 1000);
  const bytes = fs.readFileSync(pic.path);
  fs.chmodSync(pic.path, 0o600);
  const other = Buffer.from(bytes);
  other[other.length - 20] ^= 0xff; // inside the padding chunk: same size, other bytes
  fs.writeFileSync(pic.path, other);
  fs.chmodSync(pic.path, 0o400);
  fs.utimesSync(pic.path, at, at);
  const changed = fs.statSync(pic.path);
  assert.deepEqual([changed.ino, changed.size, changed.mtimeMs], [was.ino, was.size, was.mtimeMs], 'the same file, size and modification time');
  f.rt.sessions.update(f.sb.id, { reviewPictures: {} });
  const read = await bytesRead(pic.path, () => f.during('beta', async () => {}));
  assert.ok(read > 0, 'the changed file is read again');
  const now = fs.statSync(pic.path);
  assert.notEqual(now.ino, was.ino, 'refused and made anew');
  assert.deepEqual(fs.readFileSync(pic.path), bytes, 'with the picture’s own bytes');
});

test('a file checked within the clock’s tick of its last change is read again at its next check', async () => {
  const path = `${tempDir('pb-racy-')}/copy.png`;
  const bytes = sized(200_000);
  fs.writeFileSync(path, bytes, { mode: 0o400 });
  const p = { size: bytes.length, sha256: (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex') };
  const { ctimeMs } = fs.statSync(path);
  const realNow = Date.now;
  try {
    // Checked 1 ms after its change: a write in the same tick could leave its times as they are, so neither check keeps.
    Date.now = () => ctimeMs + 1;
    for (let i = 0; i < 2; i++) assert.ok((await bytesRead(path, () => verifiedFile(path, p))) > 0, `check ${i + 1} reads it`);
    // Checked once it has settled: the first check reads it and is kept, so the second reads nothing.
    Date.now = () => ctimeMs + 10_000;
    assert.ok((await bytesRead(path, () => verifiedFile(path, p))) > 0, 'a settled file’s first check reads it');
    assert.equal(await bytesRead(path, () => verifiedFile(path, p)), 0, 'and its next reads nothing');
  } finally {
    Date.now = realNow;
  }
});
