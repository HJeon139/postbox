// A file a review has already, sent again (#2219, server/review-files.mjs): the review keeps the copy it has, with no room
// asked for and no revision, and a lost copy goes back under its own id.

import assert from 'node:assert/strict';
import { mkdir, rm, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { copiesIn, copyOf, png, reviewBlock, setup } from './review-files-fixture.mjs';

const FIG = [{ path: 'figs/a.png' }];
/** A fixture whose agent has figs/a.png, of these bytes. */
async function withFile(bytes = png(4, 3)) {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/a.png'), bytes);
  return f;
}
const folderOf = (f, id) => join(f.root, 'data/reviews', f.t.id, `${f.review(id).id}.files`);
const FULL = async () => ({ bsize: 1, bavail: 0 });

test('#2219 an unchanged file keeps the copy the review has, even with no room for another, and isn’t a revision', async () => {
  const f = await withFile();
  await f.call('show_block', reviewBlock('fig', FIG));
  const before = f.review('fig').files;
  arrange.diskOf(f.rt, FULL);
  // Written again, with the same bytes.
  await writeFile(join(f.folder, 'figs/a.png'), png(4, 3));
  const r = await f.call('update_block', reviewBlock('fig', FIG));
  assert.match(r.text, /^Nothing in fig changed/);
  await f.call('update_block', reviewBlock('fig', FIG, '![Today](figs/a.png) reworded'));
  assert.equal(f.review('fig').revision, 2);
  assert.deepEqual(f.review('fig').files, before);
  assert.equal(f.review('fig').skipped, undefined);
  assert.equal((await copiesIn(f)).length, 1);
});

test('#2219 the same from a side thread, where the review’s update is to one in the conversation', async () => {
  const f = await withFile();
  await f.call('show_block', reviewBlock('fig', FIG));
  const before = f.review('fig').files;
  arrange.diskOf(f.rt, FULL);
  const { args, ...given } = await f.rt.assets.blockFiles(f.se.id, 'update_block', reviewBlock('fig', FIG, 'Reworded'), { threadId: 'th_side' });
  assert.deepEqual(given.files, before);
  assert.deepEqual(given.staged, []);
});

test('#2219 a lost or cut copy is put back under its own id when its agent sends the file again, which is no revision', async () => {
  const f = await withFile();
  await f.call('show_block', reviewBlock('fig', FIG));
  const [file] = f.review('fig').files;
  const path = join(folderOf(f, 'fig'), file.copy);
  for (const lose of [() => rm(path), () => truncate(path, 10)]) {
    await lose();
    const r = await f.call('update_block', reviewBlock('fig', FIG));
    assert.match(r.text, /^Updated the files of fig; it still waits/, 'the page is told, so it draws it');
    assert.deepEqual(f.review('fig').files, [file]);
    assert.deepEqual(await copyOf(f, 'fig', file), png(4, 3));
  }
  assert.equal(f.review('fig').revision ?? 1, 1);
  // On one the person approved, it stays approved.
  arrange.setItem(f.rt, f.t.id, f.review('fig').id, { answered: true, answer: { action: 'submit', values: { verdict: 'approve' }, read: true, revision: 1 } });
  await rm(path);
  assert.match((await f.call('update_block', reviewBlock('fig', FIG))).text, /^Updated the files of fig; it stays answered/);
  assert.equal(f.review('fig').answered, true);
  assert.deepEqual(await copyOf(f, 'fig', file), png(4, 3));
});

test('#2219 lost copies put back push no replaced file out', async () => {
  const f = await withFile(png(2, 2));
  await f.call('show_block', reviewBlock('fig', FIG));
  for (let i = 0; i < 8; i++) {
    await writeFile(join(f.folder, 'figs/a.png'), png(10 + i, 3));
    await f.call('update_block', reviewBlock('fig', FIG));
  }
  const { files, pastFiles } = f.review('fig');
  assert.equal(pastFiles.length, 8);
  await rm(join(folderOf(f, 'fig'), files[0].copy));
  await f.call('update_block', reviewBlock('fig', FIG));
  assert.deepEqual([f.review('fig').files, f.review('fig').pastFiles], [files, pastFiles]);
});

test('#2219 a replaced file sent again is the copy the review still has', async () => {
  const f = await withFile(png(4, 3));
  await f.call('show_block', reviewBlock('fig', FIG));
  const [first] = f.review('fig').files;
  await writeFile(join(f.folder, 'figs/a.png'), png(8, 8));
  await f.call('update_block', reviewBlock('fig', FIG));
  await writeFile(join(f.folder, 'figs/a.png'), png(4, 3));
  await f.call('update_block', reviewBlock('fig', FIG));
  assert.deepEqual(f.review('fig').files, [first]);
  assert.deepEqual(
    f.review('fig').pastFiles.map((x) => x.width),
    [8],
  );
});

test('#2219 the same bytes from a new path are named by it', async () => {
  const f = await withFile();
  await f.call('show_block', reviewBlock('fig', FIG));
  const [file] = f.review('fig').files;
  await mkdir(join(f.folder, 'new'));
  await writeFile(join(f.folder, 'new/a.png'), png(4, 3));
  await f.call('update_block', reviewBlock('fig', [{ path: 'new/a.png' }], '![Today](new/a.png)'));
  assert.deepEqual(f.review('fig').files, [{ ...file, ref: 'new/a.png' }]);
});
