// A typed copy is held to the file it was checked as (#2581, server/review-picture-files.mjs): a reader of its bytes,
// and a turn that lets its agent open it, take that file only, not another put at its name since; and two that need one
// copy at once get the one file.

import assert from 'node:assert/strict';
import fs, { chmodSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { fitWithin, picturesOf, verifiedBytes, verifiedSync } from '../server/review-picture-files.mjs';
import { grantTo } from '../server/review-picture-grants.mjs';
import { room } from './review-pictures-room.mjs';

/** Puts a file with the same bytes and mode at the copy’s name, as another writer could. @param {string} path */
function replaced(path) {
  const bytes = readFileSync(path);
  writeFileSync(`${path}.other`, bytes, { mode: 0o400 });
  chmodSync(`${path}.other`, 0o400);
  renameSync(`${path}.other`, path);
}

test('a copy replaced at its name after its check is neither read nor let open', async () => {
  const f = await room(undefined, { promptImages: 'files' });
  const pic = f.asked().message.pictures.given[0];
  assert.ok(await verifiedBytes(pic.path, pic), 'the copy as checked reads');
  replaced(pic.path);
  assert.equal(await verifiedBytes(pic.path, pic), null, 'another file at its name, with the same bytes, doesn’t');
  assert.equal(verifiedSync(pic.path, pic), null);
  /** @type {any} */
  const turn = {};
  /** @type {any} */
  const ctx = {};
  grantTo(turn, ctx, [{ path: pic.path, copy: pic.copy }]);
  assert.deepEqual(ctx.readFiles ?? [], [], 'nor is its agent let open it');
});

/**
 * Stand-ins for the copy’s writes: they count those to its name (writes), and hold the first rename onto it until the
 * second maker, started then (start), has looked for a copy there and found none, as a turn’s start and a read that
 * reach one picture at once can. @param {string} path @param {() => Promise<any>} start
 */
function heldFirstRename(path, start) {
  const real = { lstat: fs.promises.lstat, rename: fs.promises.rename, open: fs.promises.open };
  const out = { writes: 0, /** @type {Promise<any> | null} */ second: null, restore: () => {} };
  /** @type {() => void} */
  let looked = () => {};
  // @ts-expect-error a stand-in that counts the copies written
  fs.promises.open = async (/** @type {any} */ p, /** @type {any[]} */ ...a) => {
    if (String(p).startsWith(`${path}.`)) out.writes++;
    return real.open(p, ...a);
  };
  // @ts-expect-error a stand-in that says when the name was looked at
  fs.promises.lstat = (/** @type {any} */ p, /** @type {any[]} */ ...a) => {
    const got = real.lstat(p, ...a);
    if (p === path)
      got.then(
        () => looked(),
        () => looked(),
      );
    return got;
  };
  fs.promises.rename = async (/** @type {any} */ from, /** @type {any} */ to) => {
    if (to === path && !out.second) {
      const seen = new Promise((ok) => (looked = () => ok(undefined)));
      out.second = start();
      await seen;
      looked = () => {};
    }
    return real.rename(from, to);
  };
  syncBuiltinESMExports();
  out.restore = () => {
    Object.assign(fs.promises, real);
    syncBuiltinESMExports();
  };
  return out;
}

test('two that need one copy at once, a turn’s start and a read, get the one file, written once', async () => {
  const f = await room(undefined, { promptImages: 'files' });
  const path = f.asked().message.pictures.given[0].path;
  unlinkSync(path);
  const it = f.item();
  const fit = () => fitWithin(f.rt.store, f.t.id, it, picturesOf(f.rt.assets, f.t.id, it), { count: 8, bytes: 10_000_000 });
  const held = heldFirstRename(path, fit);
  /** @type {any[]} */
  let got;
  try {
    const first = await fit();
    got = [first, await held.second];
  } finally {
    held.restore();
  }
  const at = statSync(path);
  assert.deepEqual(
    got.map((r) => r.given.map((/** @type {any} */ p) => [p.name, p.copy.dev, p.copy.ino])),
    [[['chart.png', at.dev, at.ino]], [['chart.png', at.dev, at.ino]]],
    'each has the picture, as the file now at its name',
  );
  assert.deepEqual(
    got.map((r) => r.left),
    [[], []],
    'neither names it as unreadable',
  );
  assert.equal(held.writes, 1, 'the copy was written once');
});
