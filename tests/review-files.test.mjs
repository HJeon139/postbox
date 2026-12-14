// #780: show_block and update_block take files on a review block, read from the agent’s folders as show_app’s are
// (note as_BkHPLMds v3, §1–§3). Each is checked by its bytes (PNG, JPEG, GIF, WebP, AVIF or SVG, or since #2219 a video), copied into the
// review’s own folder, and kept on the item with its name, kept ref, copy, SHA-256, size, type and dimensions. An update without files keeps
// the list; one with files replaces it, and the files it replaces stay readable by their copies.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { openCopy } from '../server/review-copies.mjs';
import { findReviewFile, keptRef, revisedFiles } from '../server/review-files.mjs';
import { REVIEW_IMAGES } from '../shared/limits.mjs';
import * as arrange from './arrange.mjs';
import { copiesIn, png, reviewBlock, setup } from './review-files-fixture.mjs';

/** The bytes the route would serve for this file, or null. */
const reviewFile = async (rt, threadId, itemId, name, copy) => {
  const file = findReviewFile(rt.assets, threadId, itemId, (x) => x.name === name && x.copy === copy);
  const fh = file && (await openCopy(rt.store, threadId, itemId, file));
  if (!fh) return null;
  try {
    return await fh.readFile();
  } finally {
    await fh.close();
  }
};

test('#780 a review block’s file is read from the agent’s folder, checked and kept with its revision', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(640, 480));
  const r = await f.call('show_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]));
  assert.equal(r.isError, false, r.text);
  const [kept] = f.review('fig').files;
  assert.deepEqual(
    { ...kept, copy: /^[0-9a-f]{32}$/.test(kept.copy), sha256: kept.sha256.length },
    { name: 'today.png', ref: 'figs/today.png', copy: true, sha256: 64, size: png(640, 480).length, type: 'image/png', width: 640, height: 480, moves: false },
  );
  assert.deepEqual(await reviewFile(f.rt, f.t.id, f.review('fig').id, 'today.png', kept.copy), png(640, 480));
});

test('#780 the file was copied when it was shown: changing it later doesn’t change the block', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  await f.call('show_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]));
  await writeFile(join(f.folder, 'figs/today.png'), png(8, 8));
  const [kept] = f.review('fig').files;
  assert.deepEqual(await reviewFile(f.rt, f.t.id, f.review('fig').id, 'today.png', kept.copy), png(4, 3));
});

test('#780 an update without files keeps the list; one with files replaces it, and the old file is still read by its copy', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  await f.call('show_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]));
  const first = f.review('fig').files[0].copy;
  await f.call('update_block', await reviewBlock('fig', undefined, '![Today](figs/today.png) and more'));
  assert.equal(f.review('fig').files[0].copy, first, 'kept');
  await writeFile(join(f.folder, 'figs/today.png'), png(8, 8));
  await f.call('update_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]));
  const second = f.review('fig').files[0].copy;
  assert.notEqual(second, first, 'replaced');
  const id = f.review('fig').id;
  assert.deepEqual(await reviewFile(f.rt, f.t.id, id, 'today.png', first), png(4, 3), 'the earlier revision’s figure');
  assert.deepEqual(await reviewFile(f.rt, f.t.id, id, 'today.png', second), png(8, 8));
});

test('#780 nothing outside the item’s own files is served: another name, another item, or an unknown copy', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  await f.call('show_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]));
  await f.call('show_block', await reviewBlock('other'));
  const it = f.review('fig');
  const { copy } = it.files[0];
  for (const [item, name, id] of [
    [it.id, 'nope.png', copy],
    [f.review('other').id, 'today.png', copy],
    [it.id, 'today.png', 'f'.repeat(32)],
    ['it_missing', 'today.png', copy],
  ])
    assert.equal(await reviewFile(f.rt, f.t.id, item, name, id), null, `${item} ${name}`);
});

test('#780 a ref is kept only when it’s a plain relative path; otherwise only the name matches', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  await f.call('show_block', await reviewBlock('a', [{ path: 'figs/today.png' }]));
  await f.call('show_block', await reviewBlock('b', [{ path: './figs/today.png' }]));
  await f.call('show_block', await reviewBlock('c', [{ path: join(f.folder, 'figs/today.png') }]));
  assert.equal(f.review('a').files[0].ref, 'figs/today.png');
  assert.equal(f.review('b').files[0].ref, null, 'a ./ segment');
  assert.equal(f.review('c').files[0].ref, null, 'an absolute path');
});

test('#780 an HTML file named .svg or .png is never stored, and a block that isn’t a review can’t carry files', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/a.svg'), '<!doctype html><svg xmlns="http://www.w3.org/2000/svg"/>');
  await writeFile(join(f.folder, 'figs/b.png'), '<html><script>x()</script></html>');
  const shown = await f.call('show_block', await reviewBlock('x', [{ path: 'figs/a.svg' }, { path: 'figs/b.png' }]));
  assert.match(shown.text, /“a\.svg”: It isn’t a PNG, JPEG, GIF, WebP, AVIF or SVG.*\n.*“b\.png”: It isn’t a PNG, JPEG, GIF, WebP, AVIF or SVG/);
  assert.deepEqual(f.review('x').files, []);
  assert.deepEqual(await copiesIn(f), []);
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  const choice = { block: { id: 'q', type: 'choice', version: 1, fallback: 'Pick', options: [{ id: 'a', label: 'A' }], files: [{ path: 'figs/today.png' }] } };
  const r = await f.call('show_block', choice);
  assert.equal(r.isError, true);
  assert.match(r.text, /Only a review block carries files/);
});

test('#780 keptRef keeps only a plain relative path', () => {
  for (const [path, kept] of [
    ['figs/today.png', 'figs/today.png'],
    ['today.png', 'today.png'],
    ['./figs/today.png', null],
    ['figs/../today.png', null],
    ['figs//today.png', null],
    ['/abs/today.png', null],
    ['~/today.png', null],
    ['figs\\today.png', null],
    ['figs/today%2Epng', null],
    ['', null],
    [42, null],
  ])
    assert.equal(keptRef(path), kept, String(path));
});

test('#780 an answered review whose update changes only its files asks again', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  await f.call('show_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]));
  const it = f.review('fig');
  const before = it.files[0].sha256;
  arrange.setItem(f.rt, f.t.id, it.id, { answered: true, answer: { action: 'submit', values: { verdict: 'approve' }, read: true, revision: 1 } });
  await writeFile(join(f.folder, 'figs/today.png'), png(8, 8));
  // Its fallback changes too, which alone wouldn’t ask again (#286): the new figure must still reach the person.
  const next = await reviewBlock('fig', [{ path: 'figs/today.png' }]);
  next.block.fallback = 'A review, with a new figure.';
  const r = await f.call('update_block', next);
  assert.equal(r.isError, false, r.text);
  assert.equal(f.review('fig').answered, false, 'the person sees a different figure, so it asks again');
  assert.equal(f.review('fig').revision, 2);
  assert.notEqual(f.review('fig').files[0].sha256, before, 'with the new figure');
});

test('#780 a name that could break the route’s header, such as one with a quote, is never stored', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  const files = ['a"b.png', 'a b.png', 'a;b.png', '../a.png'].map((name) => ({ name, path: 'figs/today.png' }));
  const r = await f.call('show_block', await reviewBlock('fig', files));
  assert.equal(r.text.match(/Its name can’t be used/g)?.length, 4, r.text);
  assert.deepEqual(f.review('fig').files, []);
  assert.deepEqual(await copiesIn(f), []);
});

test('#780 pastFiles keeps each replaced file once, and never one still on the item', () => {
  const file = (name, sha256) => ({ name, ref: null, sha256, size: 1, type: 'image/png', width: 1, height: 1 });
  const a = file('a.png', 'a'.repeat(64));
  const b = file('a.png', 'b'.repeat(64));
  const once = revisedFiles({ files: [a], pastFiles: [] }, [b]);
  assert.deepEqual(once, { files: [b], pastFiles: [a] });
  const back = revisedFiles({ files: [b], pastFiles: [a] }, [a]);
  assert.deepEqual(back, { files: [a], pastFiles: [b] }, 'a is on the item again, so it isn’t past');
  const again = revisedFiles({ files: [a], pastFiles: [b, a] }, [b]);
  assert.deepEqual(again.pastFiles, [a], 'once each');
});

test('#780 an invalid block with valid files leaves nothing on disk, and so does a refused update', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  const invalid = await reviewBlock('bad', [{ path: 'figs/today.png' }]);
  invalid.block.format = 'nope';
  const r = await f.call('show_block', invalid);
  assert.equal(r.isError, true, r.text);
  assert.deepEqual(await copiesIn(f), [], 'the files passed their checks, but the block was refused: nothing is kept');
  const update = await f.call('update_block', await reviewBlock('never-shown', [{ path: 'figs/today.png' }]));
  assert.equal(update.isError, true, update.text);
  assert.deepEqual(await copiesIn(f), [], 'an update of a block that isn’t shown keeps nothing either');
});

test('#780 a refused call never removes bytes another item already uses', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  await f.call('show_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]));
  const before = await copiesIn(f);
  assert.equal(before.length, 1);
  const again = await f.call('show_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]));
  assert.equal(again.isError, true, 'already shown');
  assert.deepEqual(await copiesIn(f), before);
  const [kept] = f.review('fig').files;
  assert.deepEqual(await reviewFile(f.rt, f.t.id, f.review('fig').id, 'today.png', kept.copy), png(4, 3));
});

test('#780 pastFiles keeps only the newest replaced files, however many updates there are', () => {
  const file = (i) => ({ name: 'a.png', ref: null, sha256: i.toString(16).padStart(64, '0'), size: 1, type: 'image/png', width: 1, height: 1 });
  let item = { files: [file(0)], pastFiles: [] };
  for (let i = 1; i <= 20; i++) item = revisedFiles(item, [file(i)]);
  assert.equal(REVIEW_IMAGES.reviewPastFiles, 8);
  assert.deepEqual(
    item.pastFiles.map((x) => Number.parseInt(x.sha256, 16)),
    [12, 13, 14, 15, 16, 17, 18, 19],
    'the 8 newest it replaced, oldest first',
  );
  assert.deepEqual(item.files, [file(20)]);
});

test('#780 a withdraw or an outcome can’t carry files, since no revision would keep them', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  await f.call('show_block', await reviewBlock('fig'));
  const files = [{ path: 'figs/today.png' }];
  const withdraw = await f.call('update_block', { block: { id: 'fig', type: 'review', withdraw: 'Not needed.', files } });
  const outcome = await f.call('update_block', { block: { id: 'fig', type: 'review', outcome: 'Filed.', files } });
  for (const r of [withdraw, outcome]) {
    assert.equal(r.isError, true, r.text);
    assert.match(r.text, /files go with a revision/);
  }
  assert.deepEqual(await copiesIn(f), [], 'nothing stored');
  assert.equal(f.review('fig').closed ?? null, null, 'and the withdraw wasn’t applied');
});

test('#780 a review can’t become another type, so its figures never outlive it: the update is refused, and they stay', async () => {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  await f.call('show_block', await reviewBlock('fig', [{ path: 'figs/today.png' }]));
  const it = f.review('fig');
  const { copy } = it.files[0];
  const asCode = await f.call('update_block', { block: { id: 'fig', type: 'code', version: 1, fallback: 'x', code: 'x' } });
  assert.equal(asCode.isError, true);
  assert.match(asCode.text, /can’t change a block’s type/);
  assert.equal(f.review('fig').block.type, 'review');
  assert.deepEqual(await reviewFile(f.rt, f.t.id, it.id, 'today.png', copy), png(4, 3), 'still a review, still served');
  assert.equal((await copiesIn(f)).length, 1);
});
