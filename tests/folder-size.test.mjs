import assert from 'node:assert/strict';
import { chmodSync, linkSync, lstatSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { folderSize } from '../server/folder-size.mjs';
import { tempDir } from './temp-dirs.mjs';

const MB = 1024 * 1024;
/** What a file or folder takes on the disk, as the measure counts it: its blocks, or its size where there are none. */
const taken = (/** @type {string} */ p) => {
  const st = lstatSync(p);
  return Number.isFinite(st.blocks) ? st.blocks * 512 : st.size;
};

/** A data folder with two files of known size, in a folder and a folder inside it. */
function dataFolder() {
  const root = tempDir('pb-folder-size-');
  mkdirSync(join(root, 'blobs', 'ab'), { recursive: true });
  writeFileSync(join(root, 'events.jsonl'), Buffer.alloc(3000, 7));
  writeFileSync(join(root, 'blobs', 'ab', 'file'), Buffer.alloc(MB, 7));
  return root;
}

test('folderSize counts every file and folder in the data folder, at what each takes on the disk', () => {
  const root = dataFolder();
  const paths = [root, join(root, 'events.jsonl'), join(root, 'blobs'), join(root, 'blobs', 'ab'), join(root, 'blobs', 'ab', 'file')];
  const got = folderSize(root);
  assert.deepEqual(got, { bytes: paths.reduce((n, p) => n + taken(p), 0), partial: false });
  assert.ok(got.bytes >= MB + 3000, 'at least the bytes written');
});

test('folderSize follows no link, to a folder or a file, and counts the link alone', () => {
  const root = dataFolder();
  const before = folderSize(root).bytes;
  const outside = tempDir('pb-folder-size-outside-');
  writeFileSync(join(outside, 'big'), Buffer.alloc(8 * MB, 7));
  symlinkSync(outside, join(root, 'to-folder'));
  symlinkSync(join(outside, 'big'), join(root, 'to-file'));
  const got = folderSize(root);
  assert.equal(got.bytes, before + taken(join(root, 'to-folder')) + taken(join(root, 'to-file')));
  assert.ok(got.bytes < before + MB, 'the 8 MB behind the links isn’t counted');
});

test('folderSize of a data folder that is itself a link measures the folder it leads to, as du -H does', () => {
  const root = dataFolder();
  const link = join(tempDir('pb-folder-size-link-'), 'data');
  symlinkSync(root, link);
  assert.deepEqual(folderSize(link), folderSize(root));
  assert.ok(folderSize(link).bytes >= MB + 3000, 'at least the bytes written behind the link');
});

test('folderSize counts a file with two names in the folder once', () => {
  const root = dataFolder();
  const before = folderSize(root).bytes;
  linkSync(join(root, 'blobs', 'ab', 'file'), join(root, 'typed-link'));
  assert.equal(folderSize(root).bytes, before);
});

test('folderSize skips a folder it can’t read and counts the rest', { skip: process.getuid?.() === 0 && 'root reads any folder' }, (t) => {
  const root = dataFolder();
  const shut = join(root, 'shut');
  mkdirSync(shut);
  writeFileSync(join(shut, 'inside'), Buffer.alloc(4 * MB, 7));
  const open = folderSize(root).bytes;
  const inside = taken(join(shut, 'inside'));
  chmodSync(shut, 0o000);
  t.after(() => chmodSync(shut, 0o700));
  const got = folderSize(root);
  assert.equal(got.partial, false);
  assert.equal(got.bytes, open - inside, 'the shut folder itself counts, what’s in it can’t be read');
});

test('folderSize stops at its time limit with what it counted so far, and says it’s partial', () => {
  const root = dataFolder();
  let clock = 0;
  // Each folder read ticks the clock once: the limit falls after the first folder.
  const got = folderSize(root, { until: 1, now: () => clock++ });
  assert.equal(got.partial, true);
  assert.ok(got.bytes > 0 && got.bytes < folderSize(root).bytes, `counted ${got.bytes} of ${folderSize(root).bytes}`);
});

test('folderSize of a data folder that isn’t there is nothing, not a failure', () => {
  assert.deepEqual(folderSize(join(tempDir('pb-folder-size-'), 'missing')), { bytes: 0, partial: false });
});
