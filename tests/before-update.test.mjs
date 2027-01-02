// The copy of the store an update can go back to (server/update/before-update.mjs; designs/architecture/live-update.md,
// “Going back by itself”).

import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { copyStore, letGo, settleAlone, settleCopy } from '../server/update/before-update.mjs';
import { tempDir } from './temp-dirs.mjs';

const UPDATE = { from: { version: '5.1.0', folder: '/old' }, to: { version: '5.2.0', folder: '/new' }, by: '/installed' };

function folder() {
  const dir = tempDir('pb-before-update-');
  const put = (/** @type {string} */ name, /** @type {string} */ text) => writeFileSync(join(dir, name), text);
  const opened = (/** @type {string} */ version) => put('format.json', JSON.stringify({ format: 5, version }));
  put('events-1.jsonl', 'one\n');
  opened('5.1.0');
  return { dir, put, opened, read: (/** @type {string} */ name) => readFileSync(join(dir, name), 'utf8'), names: () => readdirSync(dir).sort() };
}

test('the files come back as they were, and what was added beside them goes', async () => {
  const f = folder();
  mkdirSync(join(f.dir, 'blobs'));
  await copyStore(f.dir, UPDATE);
  f.opened('5.2.0');
  f.put('events-1.jsonl', 'changed');
  f.put('events-2.jsonl', 'new');
  for (const lock of ['postbox.lock', 'postbox.starter.lock']) f.put(lock, '1');
  assert.deepEqual(settleCopy(f.dir), { ...UPDATE, putBack: true });
  assert.equal(f.read('events-1.jsonl'), 'one\n');
  assert.equal(JSON.parse(f.read('format.json')).version, '5.1.0');
  const left = ['before-update', 'blobs', 'events-1.jsonl', 'format.json', 'postbox.lock', 'postbox.starter.lock'];
  assert.deepEqual(f.names(), left, 'the locks, the folders and the copy’s name stay');
});

test('a put-back that was cut off after some files runs again, and keeps those', async () => {
  const f = folder();
  await copyStore(f.dir, UPDATE);
  f.put('events-2.jsonl', 'new');
  renameSync(join(f.dir, 'before-update/files/events-1.jsonl'), join(f.dir, 'events-1.jsonl')); // as far as it got
  assert.equal(settleCopy(f.dir)?.putBack, true);
  assert.equal(f.read('events-1.jsonl'), 'one\n');
  assert.deepEqual(f.names(), ['before-update', 'events-1.jsonl', 'format.json']);
  settleCopy(f.dir);
  assert.equal(f.read('events-1.jsonl'), 'one\n');
});

test('a copy that can’t be read says which folder to move away, and nothing is changed', async () => {
  const f = folder();
  await copyStore(f.dir, UPDATE);
  f.put('before-update/update.json', '{"from');
  assert.throws(() => settleCopy(f.dir), /before-update.*move it/s);
  for (const text of ['null', JSON.stringify({ files: [] }), JSON.stringify({ ...UPDATE })]) {
    f.put('before-update/update.json', text);
    assert.throws(() => settleCopy(f.dir), /before-update.*move it/s, text);
  }
  f.put('before-update/update.json', JSON.stringify({ ...UPDATE, files: ['events-1.jsonl'] }));
  renameSync(join(f.dir, 'before-update/files'), join(f.dir, 'before-update/gone'));
  assert.throws(() => settleCopy(f.dir), /before-update.*move it/s);
  assert.equal(f.read('events-1.jsonl'), 'one\n');
});

test('a folder that can’t name its format is put back: a third version would have named itself', async () => {
  const f = folder();
  await copyStore(f.dir, UPDATE);
  f.put('format.json', '{"for');
  assert.equal(settleCopy(f.dir)?.putBack, true);
});

test('a link to a folder on another disk doesn’t stop an update', async () => {
  const f = folder();
  symlinkSync(tempDir('pb-other-disk-'), join(f.dir, 'workspaces'));
  await copyStore(f.dir, UPDATE);
  settleCopy(f.dir);
  assert.ok(f.names().includes('workspaces'));
});

test('a copy is dropped, and nothing put back, once a third version has used the folder', async () => {
  const f = folder();
  await copyStore(f.dir, UPDATE);
  f.opened('5.3.0');
  f.put('events-1.jsonl', 'one\nsent since\n');
  assert.deepEqual(settleCopy(f.dir), { ...UPDATE, putBack: false });
  assert.equal(f.read('events-1.jsonl'), 'one\nsent since\n');
});

test('a copy that wasn’t finished, or was let go, is deleted and never put back', async () => {
  const f = folder();
  await copyStore(f.dir, UPDATE);
  f.put('events-1.jsonl', 'later');
  letGo(f.dir);
  assert.equal(settleCopy(f.dir), null);
  await copyStore(f.dir, UPDATE);
  renameSync(join(f.dir, 'before-update'), join(f.dir, 'before-update.part'));
  assert.equal(settleCopy(f.dir), null);
  assert.equal(f.read('events-1.jsonl'), 'later');
  assert.deepEqual(f.names(), ['events-1.jsonl', 'format.json']);
});

test('a Postbox with no starter puts the copy back, and lets it go before it opens the folder', async () => {
  const f = folder();
  await copyStore(f.dir, UPDATE);
  f.put('events-1.jsonl', 'changed');
  settleAlone(f.dir);
  assert.equal(f.read('events-1.jsonl'), 'one\n');
  assert.deepEqual(f.names(), ['events-1.jsonl', 'format.json']);
  f.put('events-1.jsonl', 'later');
  settleAlone(f.dir);
  assert.equal(f.read('events-1.jsonl'), 'later');
});

test('a store file that is a link stops the copy, since putting it back would replace the link', async () => {
  const f = folder();
  symlinkSync('/nowhere/events-2.jsonl', join(f.dir, 'events-2.jsonl'));
  await assert.rejects(copyStore(f.dir, UPDATE), /events-2\.jsonl.*link/);
  assert.deepEqual(f.names(), ['events-1.jsonl', 'events-2.jsonl', 'format.json']);
});
