// A review’s typed copies are bound to the picture they’re of (#2581, server/review-picture-files.mjs): a copy is used
// only in the review’s own folder, reached through no link below the data folder; only a copy with one name, the
// picture’s size and hash is used, and a new one is read-only; and a turn is let read a copy only once it’s checked,
// never a path predicted for a file that isn’t there.

import assert from 'node:assert/strict';
import { link, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import * as files from '../server/review-picture-files.mjs';
import { room } from './review-pictures-room.mjs';

const ROOM = { count: 8, bytes: 2_621_440 };
/** The review’s picture, fitted now. @param {any} f */
const fit = (f) => files.fitWithin(f.rt.store, f.t.id, f.item(), files.picturesOf(f.rt.assets, f.t.id, f.item()), { ...ROOM }, { files: true });

test('a copy reached through a link below the data folder is never used or made there', async () => {
  const f = await room();
  const path = f.asked().message.pictures.given[0].path;
  const folder = dirname(path);
  // The review’s folder of copies moved elsewhere, and a link left at its name: the copy there is the picture’s bytes.
  const away = join(f.root, 'elsewhere');
  await rename(folder, away);
  await symlink(away, folder);
  const { given, left } = await fit(f);
  assert.deepEqual(given, []);
  assert.deepEqual(
    left.map((l) => [l.name, l.why, l.path]),
    [['chart.png', 'unread', undefined]],
  );
});

test('a copy with a second name is replaced, and a new copy is read-only', async () => {
  const f = await room();
  const path = f.asked().message.pictures.given[0].path;
  const other = join(f.root, 'other-name.png');
  await link(path, other);
  assert.equal((await stat(path)).nlink, 2);
  const { given } = await fit(f);
  assert.equal(given[0].path, path);
  const now = await stat(path);
  assert.equal(now.nlink, 1, 'its own file now, which the other name can’t change');
  assert.notEqual(now.ino, (await stat(other)).ino);
  assert.equal(now.mode & 0o777, 0o400);
});

test('a turn is let read only a checked copy, never a path predicted for a file that isn’t the picture', async () => {
  const f = await room(undefined, { promptImages: 'files' });
  const path = f.asked().message.pictures.given[0].path;
  const source = files.picturesOf(f.rt.assets, f.t.id, f.item())[0].from;
  // The review’s own bytes changed under it, and the copy gone: there’s nothing to check a copy against.
  await rm(path, { force: true });
  await writeFile(source, 'not the picture');
  const reads = await f.during('beta', async (c) => c.readFiles);
  assert.equal(reads.includes(path), false, JSON.stringify(reads));
});

test('a picture’s bytes are read no further than one past its size', async () => {
  const f = await room();
  const p = f.asked().message.pictures.given[0];
  assert.ok(await files.verifiedBytes(p.path, p));
  const grown = join(f.root, 'grown.png');
  await writeFile(grown, Buffer.concat([await readFile(p.path), Buffer.alloc(1024)]));
  assert.equal(await files.verifiedBytes(grown, p), null);
});
