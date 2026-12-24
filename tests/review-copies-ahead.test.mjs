// #2602: a review’s copies are placed in its folder and synced before the call’s tick, off the server’s thread
// (server/review-copies.mjs, placeAhead). Until the item names them, a tidy leaves them, a refused call removes them,
// and a conversation that’s gone gets no folder made again.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fsp, { readdir, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDataFolder } from '../server/data-folder.mjs';
import { clearUnnamed, place, placeAhead, tidy } from '../server/review-copies.mjs';
import * as arrange from './arrange.mjs';
import { copiesIn, copyOf, png, reviewBlock, setup } from './review-files-fixture.mjs';
import { handleWith } from './store-jsonl-fixture.mjs';
import { untilTurns } from './until-turns.mjs';

const FIG = [{ path: 'figs/a.png' }];
/** A fixture whose agent has figs/a.png. */
async function withFile() {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/a.png'), png(4, 3));
  return f;
}
const folderOf = (/** @type {any} */ f, /** @type {string} */ id) => join(f.root, 'data/reviews', f.t.id, `${f.review(id).id}.files`);

test('#2602 a copy placed ahead of its update is left by a tidy meanwhile, and named by the update', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  await writeFile(join(f.folder, 'figs/b.png'), png(5, 5));
  const { args, settle, ...given } = await f.rt.assets.blockFiles(f.se.id, 'update_block', await reviewBlock('fig', [{ path: 'figs/b.png' }], 'Reworded'));
  const [ahead] = /** @type {any[]} */ (given.staged);
  assert.equal(ahead.path, join(folderOf(f, 'fig'), ahead.copy), 'in the review’s folder before the update’s tick');
  await tidy(f.store, f.t.id, f.review('fig').id);
  assert.ok(existsSync(ahead.path), 'a tidy meanwhile leaves it');
  const r = await f.rt.toolsFor(f.se.id).update_block(args, given);
  assert.equal(r.ok, true, r.message);
  await settle?.(given.held === true);
  assert.equal(f.review('fig').files[0].copy, ahead.copy);
  assert.deepEqual(await copyOf(f, 'fig', f.review('fig').files[0]), png(5, 5));
});

test('#2602 an update refused after its copies were placed ahead keeps none of them', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const before = await copiesIn(f);
  await writeFile(join(f.folder, 'figs/b.png'), png(5, 5));
  const { args, settle, ...given } = await f.rt.assets.blockFiles(
    f.se.id,
    'update_block',
    await reviewBlock('fig', [...FIG, { path: 'figs/b.png' }], 'Reworded'),
  );
  assert.equal((await copiesIn(f)).length, before.length + 1, 'placed ahead');
  const [ahead] = /** @type {any[]} */ (given.staged);
  // The item lets its files go, so the update is refused; the review’s own copy goes with them, at its tidy.
  arrange.setItem(f.rt, f.t.id, f.review('fig').id, { files: [], pastFiles: [] });
  const r = await f.rt.toolsFor(f.se.id).update_block(args, given);
  assert.equal(r.ok, false);
  await settle?.(false);
  assert.ok(!existsSync(ahead.path), 'the copy placed ahead is gone');
  assert.ok(!(await copiesIn(f)).some((c) => c.endsWith(ahead.copy)));
});

test('#2602 a conversation erased before its copies are placed gets no folder back', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('other', FIG));
  const folder = join(f.root, 'data/reviews', f.t.id);
  const staged = [{ copy: 'a'.repeat(32), path: join(f.root, 'x'), placed: false, again: false }];
  await writeFile(staged[0].path, 'x');
  f.rt.deleteThread(f.t.id);
  await placeAhead(f.store, f.t.id, 'it_x', staged);
  await untilTurns(() => !existsSync(`${folder}.erased`), 'the erase finished');
  assert.ok(!existsSync(folder), 'no folder made again');
  assert.equal(staged[0].placed, false);
});

/** A show’s files staged and placed ahead, its call not yet made. @param {any} f */
const shownAhead = async (f) => f.rt.assets.blockFiles(f.se.id, 'show_block', await reviewBlock('fig', FIG));

test('#2602 a crash before a show’s item is written leaves its copies only until the next start', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('kept', FIG));
  const { itemId } = await shownAhead(f);
  const folder = join(f.root, 'data/reviews', f.t.id);
  assert.ok(existsSync(join(folder, `${itemId}.files`)), 'placed ahead');
  await f.store.close();
  const { store } = await openDataFolder(join(f.root, 'data'));
  assert.deepEqual(await readdir(folder), [`${store.items(f.t.id).find((i) => i.block?.id === 'kept').id}.files`]);
  await store.close();
});

test('#2602 a refused show leaves no folder of its own', async () => {
  const f = await withFile();
  const { itemId, settle } = await shownAhead(f);
  await settle?.(false);
  assert.ok(!existsSync(join(f.root, 'data/reviews', f.t.id, `${itemId}.files`)));
});

test('#2602 a copy synced ahead under another item’s folder is placed again by the tick', async () => {
  const f = await withFile();
  const { files, staged } = await shownAhead(f);
  place(f.store, f.t.id, 'it_other', { files, staged });
  assert.ok(existsSync(join(f.root, 'data/reviews', f.t.id, 'it_other.files', staged[0].copy)));
});

test('#2602 a store that takes nothing more gets no copy placed ahead', async (t) => {
  const f = await withFile();
  t.mock.getter(f.store, 'retiring', () => true);
  const { staged } = await shownAhead(f);
  t.mock.restoreAll();
  assert.equal(staged[0].placed, false);
});

test('#2602 a copy whose folder’s sync failed ahead is synced by the tick', async (t) => {
  const f = await withFile();
  const realOpen = fsp.open;
  t.mock.method(fsp, 'open', async (/** @type {any} */ p, /** @type {any} */ flags, /** @type {any} */ mode) => {
    const handle = await realOpen(p, flags, mode);
    const fails = () => Promise.reject(Object.assign(new Error('i/o error'), { code: 'EIO', syscall: 'fsync' }));
    return String(p).endsWith('.files') ? handleWith(handle, { sync: fails }) : handle;
  });
  syncBuiltinESMExports();
  const { staged } = await shownAhead(f);
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.deepEqual([staged[0].placed, staged[0].synced], [true, undefined]);
});

test('#2602 a fault while placing ahead that isn’t the disk’s is thrown, not left for the tick', async () => {
  const f = await withFile();
  const staged = [{ copy: /** @type {any} */ (null), path: join(f.root, 'x'), placed: false, again: false }];
  await assert.rejects(placeAhead(f.store, f.t.id, 'it_x', staged), { code: 'ERR_INVALID_ARG_TYPE' });
});

test('#2602 a start in a data folder whose log lost a record keeps a show’s unnamed copies', async () => {
  const f = await withFile();
  const { itemId } = await shownAhead(f);
  f.store.state.incomplete = true;
  await clearUnnamed(f.store);
  assert.ok(existsSync(join(f.root, 'data/reviews', f.t.id, `${itemId}.files`)), 'its item may be the record lost');
});

test('#2602 the first show in a conversation syncs every folder it made, before the tick', async (t) => {
  const f = await withFile();
  /** @type {string[]} */
  const synced = [];
  const realOpen = fsp.open;
  t.mock.method(fsp, 'open', async (/** @type {any} */ p, /** @type {any} */ flags, /** @type {any} */ mode) => {
    const handle = await realOpen(p, flags, mode);
    return flags === 'r' ? handleWith(handle, { sync: () => handle.sync().then(() => synced.push(String(p))) }) : handle;
  });
  syncBuiltinESMExports();
  const { itemId } = await shownAhead(f);
  t.mock.restoreAll();
  syncBuiltinESMExports();
  const data = join(f.root, 'data');
  for (const folder of [data, join(data, 'reviews'), join(data, 'reviews', f.t.id), join(data, 'reviews', f.t.id, `${itemId}.files`)])
    assert.ok(synced.includes(folder), `${folder} synced: ${synced.join(', ')}`);
});

test('#2602 a copy that couldn’t be placed ahead, in a call refused, is still one a tidy removes', async (t) => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  await writeFile(join(f.folder, 'figs/b.png'), png(5, 5));
  t.mock.method(fsp, 'rename', () => Promise.reject(Object.assign(new Error('i/o error'), { code: 'EIO', syscall: 'rename' })));
  syncBuiltinESMExports();
  const { staged, settle } = await f.rt.assets.blockFiles(f.se.id, 'update_block', await reviewBlock('fig', [{ path: 'figs/b.png' }], 'Reworded'));
  t.mock.restoreAll();
  syncBuiltinESMExports();
  await settle?.(false);
  const left = join(folderOf(f, 'fig'), staged[0].copy);
  await writeFile(left, 'x');
  await tidy(f.store, f.t.id, f.review('fig').id);
  assert.ok(!existsSync(left));
});

/** A folder of copies with no item, in a live conversation, as a crash before a show’s item leaves one. @param {any} f @param {string} name */
const leftIn = async (f, name) => {
  const folder = join(f.root, 'data/reviews', f.t.id, name);
  await fsp.mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'a'.repeat(32)), 'x');
  return folder;
};

test('#2602 a Retry leaves a show’s unnamed copies, since a call may be placing them', async () => {
  const f = await withFile();
  await f.store.close();
  const { store } = await openDataFolder(join(f.root, 'data'));
  const left = await leftIn(f, 'it_placing.files');
  store.fail(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }));
  await store.reload();
  assert.ok(existsSync(left));
  await store.close();
});

test('#2602 a start removes only a show’s folder of copies, not a text or a journal with no item', async () => {
  const f = await withFile();
  const [files, texts, journal] = [await leftIn(f, 'it_x.files'), await leftIn(f, 'it_x.texts'), join(f.root, 'data/reviews', f.t.id, 'it_x.jsonl')];
  await writeFile(journal, '');
  await f.store.close();
  const { store } = await openDataFolder(join(f.root, 'data'));
  assert.deepEqual([files, texts, journal].map(existsSync), [false, true, true]);
  await store.close();
});

test('#2602 a fault while placing a call’s copies ahead removes them, and refuses the call', async (t) => {
  const f = await withFile();
  t.mock.method(fsp, 'rename', () => Promise.reject(new TypeError('not the disk’s')));
  syncBuiltinESMExports();
  await assert.rejects(shownAhead(f), TypeError);
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.deepEqual(await readdir(join(f.root, 'data/reviews/staged')), []);
});
