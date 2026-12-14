// A review’s file from before it kept copies of its own (#2219) is in the blob store, by its SHA-256 (#780): it’s served
// from there as it was, kept when its agent sends it again, and one gone from the store is the route’s same 404 (#825).

import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { servedReviewFile } from '../server/review-files.mjs';
import * as arrange from './arrange.mjs';
import { copiesIn, copyOf, png, reviewBlock, setup } from './review-files-fixture.mjs';

const ANSWER = { action: 'submit', values: { verdict: 'approve' }, read: true, revision: 1, at: 5 };

/** A review from before copies, with one GIF-free picture in the blob store. */
async function older() {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  await f.call('show_block', reviewBlock('fig'));
  const { sha256, size } = await f.rt.blobs.put(png(4, 3));
  const file = { name: 'today.png', ref: 'figs/today.png', sha256, size, type: 'image/png', width: 4, height: 3 };
  arrange.setItem(f.rt, f.t.id, f.review('fig').id, { files: [file] });
  return { f, file, served: () => servedReviewFile(f.rt.assets, f.t.id, f.review('fig').id, 'today.png', sha256) };
}

test('#2219 a picture from before copies is served from the blob store, and one gone from it is a miss', async () => {
  const { f, file, served } = await older();
  assert.deepEqual((await served())?.bytes, png(4, 3));
  await rm(arrange.blobPath(f.rt, file.sha256));
  assert.equal(await served(), null);
});

test('#2219 sent again unchanged, it stays in the blob store, with no copy and no revision', async () => {
  const { f, file, served } = await older();
  const r = await f.call('update_block', reviewBlock('fig', [{ path: 'figs/today.png' }]));
  assert.equal(r.isError, false, r.text);
  assert.equal(f.review('fig').revision ?? 1, 1);
  assert.deepEqual(f.review('fig').files, [{ ...file, moves: false }], 'its record says more, and names the same bytes');
  assert.deepEqual((await served())?.bytes, png(4, 3));
  assert.deepEqual(await copiesIn(f), []);
});

for (const [state, patch] of Object.entries({
  waiting: {},
  answered: { answered: true, answer: ANSWER },
  dismissed: { answered: true, answer: { ...ANSWER, action: 'dismiss', values: {} }, closed: { by: 'person', at: 5 } },
  withdrawn: { answered: true, closed: { by: 'agent', handle: 'alpha', reason: 'Done.', at: 5 } },
}))
  test(`#2219 on an old review that’s ${state}, its files sent again fill in their records, and clear and open nothing`, async () => {
    const { f, file } = await older();
    arrange.setItem(f.rt, f.t.id, f.review('fig').id, patch);
    const stands = () => {
      const { answered, answer, closed, revision = 1 } = f.review('fig');
      return { answered, answer, closed, revision };
    };
    const before = stands();
    const again = () => f.call('update_block', reviewBlock('fig', [{ path: 'figs/today.png' }]));
    assert.match((await again()).text, /^Updated the files of fig;/);
    assert.deepEqual(f.review('fig').files, [{ ...file, moves: false }]);
    assert.deepEqual(stands(), before);
    assert.match((await again()).text, /^Nothing in fig changed/, 'and once is enough');
  });

test('#2219 one gone from the blob store, sent again, gets a copy of its own, in place', async () => {
  const { f, file } = await older();
  await rm(arrange.blobPath(f.rt, file.sha256));
  const r = await f.call('update_block', reviewBlock('fig', [{ path: 'figs/today.png' }]));
  assert.match(r.text, /^Updated the files of fig; it waits on the person/);
  const { files, pastFiles } = f.review('fig');
  assert.deepEqual(await copyOf(f, 'fig', files[0]), png(4, 3));
  assert.equal(pastFiles?.length ?? 0, 0, 'the lost one isn’t filed as replaced');
});

test('#825 a damaged blob is still an error, not passed off as a missing one', async () => {
  const { f, file, served } = await older();
  await writeFile(arrange.blobPath(f.rt, file.sha256), 'not the bytes it was stored as');
  await assert.rejects(served(), /damaged/);
});
