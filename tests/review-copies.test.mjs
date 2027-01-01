// A review’s files on disk (#2219, server/review-copies.mjs): copied whole during the call, named by the item only once
// they’re in its folder, and removed when nothing names them. Each test calls the tools as an agent does.

import assert from 'node:assert/strict';
import fs, { existsSync } from 'node:fs';
import fsp, { appendFile, mkdir, readFile, rename, stat, truncate, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDataFolder } from '../server/data-folder.mjs';
import { DISK_RESERVE } from '../server/disk-room.mjs';
import { place, stage, tidy } from '../server/review-copies.mjs';
import { settleErased } from '../server/review-folders.mjs';
import * as arrange from './arrange.mjs';
import { copiesIn, copyOf, png, reviewBlock, setup } from './review-files-fixture.mjs';
import { handleWith } from './store-jsonl-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';
import { untilTurns } from './until-turns.mjs';

const MiB = 1024 * 1024;
const FIG = [{ path: 'figs/a.png' }];
/** A fixture whose agent has figs/a.png, of these bytes. */
async function withFile(bytes = png(4, 3)) {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/a.png'), bytes);
  return f;
}
const folderOf = (f, id) => join(f.root, 'data/reviews', f.t.id, `${f.review(id).id}.files`);
const why = (f, id) => f.review(id).skipped?.map((x) => x.why);
/** Free space by the number of times it’s read; act runs at that read, so in the middle of a copy. */
const disk = (frees, act = async (_n) => {}) => {
  let n = 0;
  return async () => {
    await act(++n);
    return { bsize: 1, bavail: frees[Math.min(n, frees.length) - 1] };
  };
};
const LOTS = 100 * DISK_RESERVE;

test('#2219 a copy is its owner’s alone, in a folder of the review’s own, and nothing is left unfinished', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const [file] = f.review('fig').files;
  assert.deepEqual(await copiesIn(f), [`${f.t.id}/${f.review('fig').id}.files/${file.copy}`]);
  assert.equal((await stat(join(folderOf(f, 'fig'), file.copy))).mode & 0o777, 0o600);
  for (const folder of [folderOf(f, 'fig'), join(f.root, 'data/reviews/staged')]) assert.equal((await stat(folder)).mode & 0o777, 0o700);
});

test('#2219 the folder is synced once every copy has its name in it, before the item names them, off the server’s thread', async (t) => {
  const f = await withFile();
  await writeFile(join(f.folder, 'figs/b.png'), png(5, 5));
  /** @type {string[]} */
  const calls = [];
  // Off the server’s thread (#2602): renamed and synced through node:fs/promises, and no fsyncSync at all.
  const { open: realOpen, rename: realRename } = fsp;
  t.mock.method(fsp, 'rename', async (/** @type {any} */ from, /** @type {any} */ to) => {
    await realRename(from, to);
    if (String(to).includes('.files/')) calls.push('named');
  });
  t.mock.method(fsp, 'open', async (/** @type {any} */ p, /** @type {any} */ flags, /** @type {any} */ mode) => {
    const handle = await realOpen(p, flags, mode);
    if (!String(p).endsWith('.files')) return handle;
    return handleWith(handle, { sync: () => handle.sync().then(() => calls.push('synced')) });
  });
  t.mock.method(fs, 'fsyncSync', () => calls.push('fsyncSync'));
  t.mock.method(f.store, 'emit', function (/** @type {any[]} */ ...args) {
    if (args[0] === 'item.add' && args[1].item.block) calls.push('item');
    return Object.getPrototypeOf(this).emit.apply(this, args);
  });
  syncBuiltinESMExports();
  t.after(() => syncBuiltinESMExports());
  await f.call('show_block', await reviewBlock('fig', [...FIG, { path: 'figs/b.png' }]));
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.deepEqual(calls, ['named', 'named', 'synced', 'item']);
});

test('#2219 a file that changes while it’s copied is skipped, saying so, and no part of it is kept', async () => {
  const bytes = png(4, 3, 40 * MiB);
  const f = await withFile(bytes);
  const path = join(f.folder, 'figs/a.png');
  for (const [what, change] of Object.entries({
    grown: () => appendFile(path, 'x'),
    'cut short': () => truncate(path, 20 * MiB),
    'written over': () => writeFile(path, Buffer.alloc(bytes.length, 7)),
    'swapped for another': async () => {
      await writeFile(`${path}.new`, png(8, 8));
      await rename(`${path}.new`, path);
    },
  })) {
    await writeFile(path, bytes);
    arrange.diskOf(
      f.rt,
      disk([LOTS], async (n) => (n === 2 ? change() : undefined)),
    );
    const id = what.replaceAll(' ', '-');
    const r = await f.call('show_block', await reviewBlock(id, FIG));
    assert.equal(r.isError, false, r.text);
    assert.deepEqual(why(f, id), ['It changed while Postbox read it. Send it again once nothing is writing to it.'], what);
    assert.deepEqual(await copiesIn(f), [], what);
  }
});

test('#2219 a good file there’s no room for is skipped in Postbox’s own words, whether it’s known first or as the disk fills', async () => {
  const f = await withFile(png(4, 3, 40 * MiB));
  const noRoom = ['There isn’t room for it on Postbox’s disk, which keeps 1 GB free. Once some space is freed, its agent can send it again.'];
  arrange.diskOf(f.rt, disk([DISK_RESERVE + 39 * MiB]));
  await f.call('show_block', await reviewBlock('first', FIG));
  assert.deepEqual(why(f, 'first'), noRoom);
  arrange.diskOf(f.rt, disk([LOTS, DISK_RESERVE]));
  await f.call('show_block', await reviewBlock('filled', FIG));
  assert.deepEqual(why(f, 'filled'), noRoom);
  assert.deepEqual(await copiesIn(f), []);
});

test('#2219 a write the disk refuses is no room when it’s full, and otherwise says to check the data folder', async () => {
  const f = await withFile();
  for (const [code, skip] of [
    ['ENOSPC', 'no-room'],
    ['EDQUOT', 'no-room'],
    ['EROFS', 'unkept'],
  ]) {
    const refuse = async () => {
      throw Object.assign(new Error(`${code}: /a/path`), { code, syscall: 'write' });
    };
    const source = {
      size: 4,
      chunks: async function* () {
        yield Buffer.from('four');
      },
      unchanged: async () => true,
    };
    await assert.rejects(stage(f.store, source, { statfs: refuse }), (/** @type {any} */ e) => e.code === skip && !e.message.includes('/a/path'));
  }
  assert.deepEqual(await copiesIn(f), []);
});

test('#2219 a ninth replaced file removes the oldest from the disk, and the newest replaced ones stay', async () => {
  const f = await withFile(png(1, 3));
  await f.call('show_block', await reviewBlock('fig', FIG));
  for (let i = 2; i <= 10; i++) {
    await writeFile(join(f.folder, 'figs/a.png'), png(i, 3));
    await f.call('update_block', await reviewBlock('fig', FIG));
  }
  const it = f.review('fig');
  assert.deepEqual(
    it.pastFiles.map((x) => x.width),
    [2, 3, 4, 5, 6, 7, 8, 9],
  );
  await tidy(f.store, f.t.id, it.id);
  const named = [...it.files, ...it.pastFiles].map((x) => `${f.t.id}/${it.id}.files/${x.copy}`).sort();
  assert.deepEqual(await copiesIn(f), named);
});

test('#2219 what a crash left in a review’s folder goes at its next update, once that’s on disk', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const left = join(folderOf(f, 'fig'), 'f'.repeat(32));
  await writeFile(left, 'x');
  await f.call('update_block', await reviewBlock('fig', FIG, 'Reworded'));
  await untilTurns(() => !existsSync(left), 'the unnamed copy removed');
  assert.equal((await copiesIn(f)).length, 1);
  assert.deepEqual(await copyOf(f, 'fig', f.review('fig').files[0]), png(4, 3));
});

test('#2219 a replaced copy stays until the update that let it go is on disk', async (t) => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const left = join(folderOf(f, 'fig'), 'f'.repeat(32));
  await writeFile(left, 'x');
  /** @type {() => void} */
  let written = () => {};
  t.mock.method(f.store, 'flush', () => new Promise((ok) => (written = () => ok(undefined))));
  const done = tidy(f.store, f.t.id, f.review('fig').id);
  await untilTurns(() => /** @type {any} */ (f.store.flush).mock.callCount() > 0, 'tidy waits for the log');
  assert.ok(existsSync(left));
  written();
  await done;
  assert.ok(!existsSync(left));
});

test('#2219 a file an update keeps, let go of by another meanwhile, refuses that update rather than name a missing file', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const { args, settle, ...given } = await f.rt.assets.blockFiles(f.se.id, 'update_block', await reviewBlock('fig', FIG, 'Reworded'));
  arrange.setItem(f.rt, f.t.id, f.review('fig').id, { files: [], pastFiles: [] });
  const r = await f.rt.toolsFor(f.se.id).update_block(args, given);
  assert.deepEqual(r, { ok: false, message: 'The update wasn’t applied: Another update changed this review’s files meanwhile. Send it again.' });
  await settle?.(false);
  assert.equal(f.review('fig').block.content, '![Today](figs/today.png)');
});

test('#2219 a review whose files can’t be put in place is refused whole, saying why without a path, and keeps none', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('other', FIG));
  const [before] = await copiesIn(f);
  // The conversation’s folder is a file, as nothing but a damaged data folder makes it.
  await rename(join(f.root, 'data/reviews', f.t.id), join(f.root, 'aside'));
  await writeFile(join(f.root, 'data/reviews', f.t.id), '');
  const r = await f.call('show_block', await reviewBlock('fig', FIG));
  assert.equal(r.isError, true);
  assert.match(r.text, /^The review wasn’t shown: Postbox couldn’t keep its files \((ENOTDIR|EEXIST)\)\. Tell the person/);
  assert.equal(f.review('fig'), undefined);
  assert.deepEqual(await copiesIn(f), []);
  assert.ok(before);
});

test('#2219 a Stop while a file is copied refuses the call, and no copy is left', async () => {
  const f = await withFile(png(4, 3, 40 * MiB));
  arrange.diskOf(
    f.rt,
    disk([LOTS], async (n) => (n === 2 ? void f.rt.stop(f.se.id, { by: 'you' }) : undefined)),
  );
  const r = await f.call('show_block', await reviewBlock('fig', FIG));
  assert.equal(r.isError, true, r.text);
  assert.match(r.text, /stopped or has ended/);
  assert.equal(f.review('fig'), undefined);
  assert.deepEqual(await copiesIn(f), []);
});

test('#2219 a conversation erased while a file is copied leaves nothing of it, and gets no folder back', async () => {
  const f = await withFile(png(4, 3, 40 * MiB));
  arrange.diskOf(
    f.rt,
    disk([LOTS], async (n) => (n === 2 ? void f.rt.deleteThread(f.t.id) : undefined)),
  );
  const r = await f.call('show_block', await reviewBlock('fig', FIG));
  assert.equal(r.isError, true, r.text);
  assert.deepEqual(await copiesIn(f), []);
  const staged = [{ copy: 'a'.repeat(32), path: join(f.root, 'x'), placed: false }];
  assert.throws(() => place(f.store, f.t.id, 'it_x', { files: [{ copy: 'a'.repeat(32), sha256: '' }], staged }), /The conversation isn’t there any more/);
});

test('#2219 erasing a conversation removes its reviews’ files, and one cut off by a crash is finished at the next load', async () => {
  const f = await withFile();
  await f.call('show_block', await reviewBlock('fig', FIG));
  const folder = join(f.root, 'data/reviews', f.t.id);
  const keep = await readFile(join(folderOf(f, 'fig'), f.review('fig').files[0].copy));
  f.rt.deleteThread(f.t.id);
  await untilTurns(() => !existsSync(folder) && !existsSync(`${folder}.erased`), 'the files removed');
  // As a crash after the erase was on disk leaves it.
  await mkdir(`${folder}.erased/it_x.files`, { recursive: true });
  await writeFile(`${folder}.erased/it_x.files/${'a'.repeat(32)}`, keep);
  await settleErased(f.store);
  assert.deepEqual(await copiesIn(f), []);
});

test('#2219 a start empties what calls were copying, and a fresh start removes every review’s files', async () => {
  const root = tempDir('pb-review-copies-');
  const leave = async () => {
    for (const folder of ['reviews/staged', 'reviews/th_1/it_1.files']) {
      await mkdir(join(root, folder), { recursive: true });
      await writeFile(join(root, folder, 'a'.repeat(32)), 'x');
    }
  };
  const there = (folder) => existsSync(join(root, folder, 'a'.repeat(32)));
  const left = () => ['reviews/staged', 'reviews/th_1/it_1.files'].map(there);
  await leave();
  const { store } = await openDataFolder(root);
  assert.deepEqual(left(), [false, true], 'a file nothing names in a thread’s folder stays: only an update of its review removes it');
  await store.close();
  await leave();
  const fresh = await openDataFolder(root, { fresh: true });
  assert.deepEqual(left(), [false, false]);
  await fresh.store.close();
});

test('#2219 a review that turns to code lists no skipped files, and one sent as code lists none', async () => {
  const f = await withFile();
  await writeFile(join(f.folder, 'figs/clip.zip'), 'PK\x03\x04');
  const zip = [{ path: 'figs/clip.zip' }];
  await f.call('show_block', await reviewBlock('fig', zip));
  assert.equal(f.review('fig').skipped.length, 1);
  const code = async (files) => ({ block: { ...(await reviewBlock('fig', files)).block, format: 'code', language: 'js' } });
  await f.call('update_block', await code());
  assert.deepEqual(f.review('fig').skipped, []);
  const r = await f.call('update_block', await code(zip));
  assert.match(r.text, /Skipped “clip\.zip”/, 'its agent still hears');
  assert.deepEqual(f.review('fig').skipped, []);
});
