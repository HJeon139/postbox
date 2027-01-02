// A turn’s start checks each typed copy of a review’s pictures once, and only where it needs one (#2581,
// server/review-pictures.mjs, withTurnPictures): a copy is reused only as Postbox wrote it, and one a running turn lets
// its agent open stays until that turn ends (server/review-picture-grants.mjs, keepUntilExit, tidyTyped).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { tidyTyped } from '../server/review-picture-grants.mjs';
import { room, sized } from './review-pictures-room.mjs';

/** Longer than a copy takes to settle before its check is kept (review-picture-bytes.mjs, SETTLED_MS). */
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

/**
 * Runs fn with each picture check in it coming as its copy was written, however slow the runner: the clock that check
 * reads to tell whether to keep it (review-picture-bytes.mjs, noteChecked) stands at fn’s start, before the copy was
 * written, so none is kept. Every other reader of Date.now gets the real time. @param {() => Promise<any>} fn
 */
async function checkedAsWritten(fn) {
  const real = Date.now;
  const at = real();
  let checks = 0;
  Date.now = () => {
    if (!new Error().stack?.includes('noteChecked')) return real();
    checks++;
    return at;
  };
  try {
    const out = await fn();
    assert.ok(checks > 0, 'a copy was checked as it was written');
    return out;
  } finally {
    Date.now = real;
  }
}

test('a turn of a backend that sees a read’s images reads no copy once it has the pictures, and checks a due one once', async () => {
  const f = await checkedAsWritten(() => room({ 'chart.png': sized(2_621_000) }));
  const pic = f.asked().message.pictures.given[0];
  await sleep(SETTLED);
  const settled = await bytesRead(pic.path, () => f.during('beta', async () => {}));
  assert.equal(settled, 0, 'no grant for a picture a read gives as an image, and nothing due');
  f.rt.sessions.update(f.sb.id, { reviewPictures: {} });
  const due = await bytesRead(pic.path, () => f.during('beta', async () => {}));
  assert.equal(due, pic.size, 'the due copy is checked once, as its first check came as it was written; Claude’s parts verify it where they’re read');
  f.rt.sessions.update(f.sb.id, { reviewPictures: {} });
  const again = await bytesRead(pic.path, () => f.during('beta', async () => {}));
  assert.equal(again, 0, 'and that check is kept (review-pictures-check-cache.test.mjs)');
  assert.deepEqual(
    f
      .turnsOf('beta')
      .at(-1)
      .message.pictures.given.map((/** @type {any} */ p) => p.name),
    ['chart.png'],
  );
});

test('a backend that opens files is still let read the owed review’s copies, checked once for grant and fitting', async () => {
  const f = await checkedAsWritten(() => room({ 'chart.png': sized(500_000) }, { promptImages: 'files' }));
  const pic = f.asked().message.pictures.given[0];
  await sleep(SETTLED);
  const settled = await bytesRead(pic.path, () => f.during('beta', async () => {}));
  assert.equal(settled, pic.size, 'its grant checks the copy once, as its first check came as it was written');
  assert.ok(f.turnsOf('beta').at(-1).ctx.readFiles.includes(pic.path));
  f.rt.sessions.update(f.sb.id, { reviewPictures: {} });
  const due = await bytesRead(pic.path, () => f.during('beta', async () => {}));
  assert.equal(due, 0, 'its grant and fitting find that check kept (review-pictures-check-cache.test.mjs)');
});

test('a typed copy left with another mode is made again, never reused', async () => {
  const f = await room();
  const pic = f.asked().message.pictures.given[0];
  const was = fs.statSync(pic.path);
  assert.equal(was.mode & 0o777, 0o400);
  fs.chmodSync(pic.path, 0o600);
  f.rt.sessions.update(f.sb.id, { reviewPictures: {} });
  await f.during('beta', async () => {});
  const now = fs.statSync(pic.path);
  assert.equal(now.mode & 0o777, 0o400, 'rewritten read-only');
  assert.notEqual(now.ino, was.ino, 'a new file, not the one whose mode changed');
});

test('a copy a running turn lets its agent open stays until that turn ends, then goes once the review no longer shows it', async () => {
  const f = await room(undefined, { promptImages: 'files' });
  const pic = f.asked().message.pictures.given[0];
  const pending = f.rt.store.pending;
  const real = pending.item.bind(pending);
  // As after an update that replaced the picture: the review no longer shows this copy’s bytes.
  const replaced = () => {
    pending.item = (/** @type {string} */ th, /** @type {string} */ id) => ({ ...real(th, id), files: [] });
  };
  try {
    await f.during('beta', async (c) => {
      assert.ok(c.readFiles.includes(pic.path), 'the turn lets its agent open the copy');
      replaced();
      await tidyTyped(f.rt.store, f.t.id, f.item().id);
      assert.ok(fs.existsSync(pic.path), 'kept while the turn that granted it runs');
    });
    // The tidy after the turn isn’t waited for (review-copies.mjs), so this waits for it, with a limit.
    for (const end = Date.now() + 5000; fs.existsSync(pic.path) && Date.now() < end; ) await new Promise((ok) => setTimeout(ok, 5));
    assert.equal(fs.existsSync(pic.path), false, 'tidied once that turn ended');
  } finally {
    pending.item = real;
  }
});
