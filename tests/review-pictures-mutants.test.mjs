// A test for each guard of a review’s pictures that a mutant survived (#2581, round 12’s review): a write of an older
// revision changes nothing, a read whose review moved asks for nothing, a revision a reader already has isn’t retired
// again, a turn stopped while it fitted saves nothing it asks again, a copy’s name leads out of no folder, and bytes are
// read through no link and only with the review’s hash. Each fails, by assertion, with its guard deleted.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { askAgain, askPictures, picturesRevised } from '../server/review-picture-asks.mjs';
import { verifiedBytes, verifiedSync } from '../server/review-picture-bytes.mjs';
import { picturesOf } from '../server/review-picture-files.mjs';
import { recordPatch } from '../server/review-picture-record.mjs';
import { turnPictures } from '../server/review-pictures.mjs';
import { png } from './png.mjs';
import { room } from './review-pictures-room.mjs';
import { tempDir } from './temp-dirs.mjs';

/** alpha’s record of the review, as held writes leave it. @param {any} f */
const record = (f) => f.rt.store.pending.session(f.sa.id).reviewPictures?.[f.item().id];
/** Writes alpha’s record of the review at a revision, with an ask of these names. @param {any} f @param {number} revision @param {string[]} [asked] */
const recordAt = (f, revision, asked) =>
  f.rt.sessions.update(f.sa.id, (/** @type {any} */ s) =>
    recordPatch(s, f.item().id, revision, 'mock@', ({ filed: _f, named: _n, ...r }) => ({
      ...r,
      names: [],
      ...(asked ? { ask: { names: asked, wakes: 0, at: Date.now() } } : {}),
    })),
  );
/** A room of gamma’s review, which alpha only reads. */
const gammas = () => room(undefined, { promptImages: 'files' }, { author: 'gamma' });

test('a write of an older revision than the record’s changes nothing: an ask again of revision 1 leaves revision 2’s record', async () => {
  const f = await gammas();
  recordAt(f, 2);
  // askAgain checks no revision of its own: only recordPatch keeps the older one out.
  askAgain(f.rt, f.sa.id, { ...f.item(), revision: 1 }, ['chart.png'], 'mock@');
  assert.equal(record(f).revision, 2, 'the record stays at revision 2');
  assert.equal(record(f).ask, undefined, 'and asks for nothing of revision 1');
});

test('a read whose review moved on while it ran asks for nothing, though the reader has no record a write could lose to', async () => {
  const f = await gammas();
  assert.equal(record(f), undefined, 'alpha has no record of the review');
  const asked = { saves: false };
  const moved = () => '[Postbox] The review changed to revision 2 while this read ran.';
  const it = { ...f.item(), revision: 1 };
  const text = askPictures(f.rt, f.rt.store.pending.session(f.sa.id), undefined, it, ['chart.png'], asked, { scope: 'mock@', moved });
  assert.equal(text, moved());
  assert.equal(asked.saves, false, 'no ask was saved');
  assert.equal(record(f), undefined, 'and no record of revision 1 was written');
  assert.deepEqual(
    f.rt.delivery.waiting(f.sa.id).filter((/** @type {any} */ e) => e.retryId?.startsWith('review-pictures ')),
    [],
    'nor a turn queued',
  );
});

test('a revision a reader already has isn’t retired again: its ask stands, and it’s told nothing', async () => {
  const f = await gammas();
  recordAt(f, 2, ['chart.png']);
  const told = () => f.rt.delivery.inbox(f.sa.id).filter((/** @type {any} */ e) => e.source === 'notice' && /changed to revision/.test(e.text ?? ''));
  for (const revision of [2, 1]) picturesRevised(f.rt, f.item().id, revision);
  assert.equal(record(f).revision, 2);
  assert.deepEqual(record(f).ask?.names, ['chart.png'], 'the ask of revision 2 stands');
  assert.deepEqual(told(), [], 'no notice says its pictures won’t come');
});

test('a turn stopped while it fitted saves nothing it asks again, even when no review is left in its batch', async () => {
  const f = await gammas();
  recordAt(f, 1, ['chart.png']);
  // The review moves on each time the batch is checked as it’s handed off (handedOff), so the second fit leaves the
  // batch empty, with an ask again of a newer revision in its memory alone, which only the Stop check keeps unsaved.
  const item = f.rt.store.pending.item.bind(f.rt.store.pending);
  let bump = 0;
  f.rt.store.pending.item = (/** @type {string} */ th, /** @type {string} */ id) => {
    const it = item(th, id);
    if (id !== f.item().id || !String(new Error().stack).includes('handedOff')) return it;
    bump += 1;
    return { ...it, revision: (it.revision ?? 1) + bump };
  };
  const abort = new AbortController();
  abort.abort();
  const turn = { id: 'rt_stopped', abort };
  /** @type {string} */
  let ended;
  try {
    const se = f.rt.store.pending.session(f.sa.id);
    const o = { pathOf: () => null, remote: false, as: /** @type {const} */ ('files') };
    ended = await turnPictures(f.rt, se, turn, { kind: 'user', text: 'Go.' }, o).then(
      () => 'returned',
      (/** @type {any} */ e) => e.name,
    );
  } finally {
    f.rt.store.pending.item = item;
  }
  assert.ok(bump > 1, `the review moved in both fits (${bump} checks)`);
  assert.equal(record(f)?.revision, 1, 'no ask of the revision it moved to was saved: the record is as it was');
  assert.equal(ended, 'AbortError', 'the fit ends with the Stop');
});

test('a review file whose copy’s name leads out of its folder gives no picture', async () => {
  const f = await gammas();
  const it = f.item();
  const file = it.files.find((/** @type {any} */ x) => x.copy);
  assert.ok(file, 'the review keeps a copy of its file');
  assert.equal(picturesOf(f.rt.assets, f.t.id, it).length, 1);
  for (const copy of [`../${file.copy}`, `sub/${file.copy}`])
    assert.deepEqual(picturesOf(f.rt.assets, f.t.id, { ...it, files: [{ ...file, copy }] }), [], copy);
});

/** A picture’s bytes in a file of their own, and what the review records of them. */
function pictureFile() {
  const dir = tempDir('pb-picture-bytes-');
  const bytes = png(40, 30);
  const path = join(dir, 'real.png');
  writeFileSync(path, bytes);
  return { dir, bytes, path, p: { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } };
}

test('a picture’s bytes are never read through a link, even to a file with its very bytes', async () => {
  const { dir, bytes, path, p } = pictureFile();
  const link = join(dir, 'link.png');
  symlinkSync(path, link);
  assert.deepEqual(await verifiedBytes(path, p), bytes, 'the file itself is read');
  assert.equal(await verifiedBytes(link, p), null);
  assert.equal(verifiedSync(link, p), null);
});

test('bytes of the picture’s size but not its hash are refused, however often the file was checked', async () => {
  const { dir, bytes, path, p } = pictureFile();
  assert.deepEqual(verifiedSync(path, p), bytes);
  const other = join(dir, 'other.png');
  writeFileSync(other, Buffer.from(bytes.map((b) => b ^ 0xff)));
  assert.equal(await verifiedBytes(other, p), null);
  assert.equal(verifiedSync(other, p), null);
});
