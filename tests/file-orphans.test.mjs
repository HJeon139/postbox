// #2230: what a deleted conversation left in the blob folder is deleted at the next load, and only then
// (server/thread-erase.mjs, server/erased-files.mjs, server/file-orphans.mjs). Each test opens the folder, erases, closes
// it and opens it again, as a restart does. What something else names is in tests/file-recount.test.mjs.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { DRAFT_MS, sweepFiles } from '../server/file-orphans.mjs';
import { Store } from '../server/store.mjs';
import { room } from './file-orphans-fixture.mjs';

test('#2230 an erased conversation’s files are deleted at the next load, not before, and their record with them', async (t) => {
  const r = await room(t);
  const file = await r.upload('attached');
  const image = await r.put('a review image from before #2219');
  const data = await r.put('an app’s data file');
  const output = await r.put('a command’s output');
  const [before, after, past] = [await r.put('before'), await r.put('after'), await r.put('a past revision’s image')];
  r.attach('c1', file.id);
  r.say('c1', { block: { type: 'review' }, files: [{ name: 'a.png', ref: null, sha256: image }], past: [{ revision: 1, files: [['a.png', null, past]] }] });
  r.store.emit('app', { id: 'ap_1', threadId: 'c1', current: 1, versions: [{ files: [{ name: 'd.json', sha256: data, size: 1 }] }] });
  r.work('c1', { kind: 'command', output: { sha256: output } });
  r.work('c1', { kind: 'change', before: { exists: true, sha256: before }, after: { exists: true, sha256: after } });
  const all = { file: file.sha, image, data, output, before, after, past };
  r.erase('c1');
  await r.store.flush();
  for (const [name, sha] of Object.entries(all)) assert.ok(r.there(sha), `${name} stays while Postbox runs`);
  await r.restart();
  for (const [name, sha] of Object.entries(all)) assert.ok(!r.there(sha), `${name} is deleted`);
  assert.deepEqual([r.store.state.erased, r.store.state.fileReleases].map(Object.keys), [[], []], 'nothing is left to do');
});

test('#2230 deleting a conversation reads none of it before it answers, however long it is', async (t) => {
  const r = await room(t);
  for (let i = 0; i < 2000; i++) r.say('c1', { text: 'x' });
  const items = r.store.state.items.c1;
  let read = 0;
  for (const item of items) Object.defineProperty(item, 'text', { enumerable: true, get: () => `x${read++}` });
  r.erase('c1');
  assert.equal(read, 0);
  assert.equal(r.store.state.items.c1, undefined, 'it’s gone already');
});

test('#2230 a file’s hard links by extension go with it, so its bytes do', async (t) => {
  const r = await room(t);
  const [gone, stays] = [await r.upload('gone'), await r.upload('stays')];
  r.attach('c1', gone.id);
  r.attach('c2', stays.id);
  const links = [r.blobs.typedPathOf(gone.sha, '.png'), r.blobs.typedPathOf(gone.sha, '.PNG', gone.id), r.blobs.typedPathOf(stays.sha, '.png', stays.id)];
  assert.ok(links.every((p) => p.includes('typed') && existsSync(p)));
  r.erase('c1');
  await r.restart();
  assert.deepEqual(links.map((p) => existsSync(p)), [false, false, true]); // biome-ignore format: one line
});

test('the same bytes uploaded to two conversations have a path each, and erasing one conversation leaves the other’s', async (t) => {
  const r = await room(t);
  const [one, two] = [await r.upload('same'), await r.upload('same')];
  r.attach('c1', one.id);
  r.attach('c2', two.id);
  const [gone, stays] = [one, two].map((f) => r.blobs.typedPathOf(f.sha, '.png', f.id));
  assert.notEqual(gone, stays);
  r.erase('c1');
  await r.restart();
  assert.equal(readFileSync(stays, 'utf8'), 'same');
  r.erase('c2');
  await r.restart();
  assert.deepEqual([r.there(two.sha), existsSync(stays), existsSync(gone)], [false, false, false]);
});

test('an erased conversation’s upload goes from its path where that’s a file of its own, as in a folder put back from a copy', async (t) => {
  for (const lost of ['the link', 'the blob']) {
    const r = await room(t);
    const [gone, stays] = [await r.upload('gone'), await r.upload('stays')];
    r.attach('c1', gone.id);
    r.attach('c2', stays.id);
    const links = [gone, stays].flatMap((f) => [
      r.blobs.typedPathOf(f.sha, '.png', f.id),
      r.blobs.typedPathOf(f.sha, '', f.id),
      r.blobs.typedPathOf(f.sha, '.png'),
    ]);
    for (const path of links) {
      const bytes = readFileSync(path);
      rmSync(path);
      writeFileSync(path, bytes);
    }
    if (lost === 'the blob') rmSync(r.blobs.pathOf(gone.sha));
    r.erase('c1');
    await r.restart();
    assert.deepEqual(links.map((p) => existsSync(p)), [false, false, false, true, true, true], lost); // biome-ignore format: one line
  }
});

test('#2230 an erased conversation’s archived turns go, with the copies only they name', async (t) => {
  const r = await room(t);
  const [only, shared] = [await r.put('only here'), await r.put('in another conversation too')];
  r.work('c1', { kind: 'change', before: { exists: true, sha256: only }, after: { exists: true, sha256: shared } });
  const archive = await r.archive('c1');
  r.work('c2', { kind: 'command', output: { sha256: shared } });
  r.erase('c1');
  await r.restart();
  assert.deepEqual([r.there(archive), r.there(only), r.there(shared)], [false, false, true]);
});

test('#2230 an erased archive waits for the copies it names, or no later load would know of them', async (t) => {
  const r = await room(t);
  const recent = await r.upload('uploaded today, and a file the agent changed', Date.now());
  r.attach('c1', recent.id);
  r.work('c1', { kind: 'command', output: { sha256: recent.sha } });
  const archive = await r.archive('c1');
  r.erase('c1');
  await r.restart();
  assert.ok(r.there(recent.sha) && r.there(archive));
  await sweepFiles(r.store, r.blobs, { now: Date.now() + DRAFT_MS });
  assert.ok(!r.there(recent.sha) && !r.there(archive), 'both go once it’s too old to be a draft');
});

test('#2230 an upload under 7 days old that an erased conversation sent may be in a draft again, so it stays until it isn’t', async (t) => {
  const r = await room(t);
  const draft = await r.upload('attached today', Date.now());
  r.attach('c1', draft.id);
  r.erase('c1');
  await r.restart();
  assert.ok(r.there(draft.sha));
  await sweepFiles(r.store, r.blobs, { now: Date.now() + DRAFT_MS });
  assert.ok(!r.there(draft.sha), 'released still, so a later load decides again');
});

test('#2230 an erase cut off before its files were read is finished at the next start, from a snapshot too', async (t) => {
  for (const snapshot of [false, true]) {
    const r = await room(t);
    const file = await r.upload('attached');
    r.attach('c1', file.id);
    // As a crash just after the erase leaves the log: everything but the release.
    const emit = r.store.emit.bind(r.store);
    r.store.emit = (type, data) => (type === 'file.release' ? null : emit(type, data));
    r.erase('c1');
    if (snapshot) await r.store.snapshot();
    await r.restart();
    assert.ok(!r.there(file.sha), `snapshot: ${snapshot}`);
    assert.deepEqual(Object.keys(r.store.state.erased), [], 'and what it said is gone');
  }
});

test('#2230 a load cut off after it deleted a file and before it recorded it is finished at the next', async (t) => {
  const r = await room(t);
  const file = await r.upload('attached');
  r.attach('c1', file.id);
  r.erase('c1');
  await r.store.flush();
  await new Promise((go) => setImmediate(go));
  rmSync(r.blobs.pathOf(file.sha));
  await r.restart();
  assert.deepEqual(Object.keys(r.store.state.fileReleases), []);
  assert.deepEqual(r.warnings, []);
});

/** Erases c1, whose one message attaches a file, and closes the store once its release is written. Gives the file. */
async function erased(/** @type {any} */ r) {
  const file = await r.upload('attached');
  r.attach('c1', file.id);
  r.erase('c1');
  await r.store.flush();
  while (Object.keys(r.store.state.erased).length) await new Promise((go) => setImmediate(go));
  await r.store.close();
  return file;
}

test('#2230 a full disk doesn’t stop the deletes that would free it, and the next load records them', async (t) => {
  const r = await room(t);
  const file = await erased(r);
  const full = () => Promise.reject(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }));
  const io = { ...fs, open: async (path, flags, mode) => Object.assign(await fs.open(path, flags, mode), flags === 'a' ? { write: full } : {}) };
  const store = await new Store(r.dir, { io }).load();
  t.mock.method(console, 'error', () => {});
  await sweepFiles(store, r.blobs);
  assert.ok(store.writable, 'and the write that failed doesn’t leave the store closed');
  await store.close().catch(() => {});
  assert.ok(!r.there(file.sha));
  assert.match(r.warnings.at(-1), /cleared the files .*couldn’t record it: no space left on device\. Its next start does/);
  await r.restart();
  assert.deepEqual(Object.keys(r.store.state.fileReleases), []);
});

test('#2230 an erase that can’t be put on disk deletes nothing: a power cut could bring the conversation back', async (t) => {
  const r = await room(t);
  const file = await erased(r);
  const store = await new Store(r.dir).load();
  const { open } = store.io;
  const sync = () => Promise.reject(new Error('the disk failed'));
  store.io = { ...store.io, open: async (path, flags, mode) => Object.assign(await open(path, flags, mode), flags === 'r' ? { sync } : {}) };
  await sweepFiles(store, r.blobs);
  await store.close();
  assert.ok(r.there(file.sha));
  assert.match(r.warnings.join('\n'), /didn’t finish clearing .*the disk failed/);
  await r.restart();
  assert.ok(!r.there(file.sha), 'and the next load that can, does');
});

test('#2230 a record of an odd shape in an erased conversation holds up nothing', async (t) => {
  for (const odd of [{ past: 'x' }, { past: { a: 1 } }, { past: [null] }, { attachments: 'a' }, { attachments: {} }, { attachments: [null] }]) {
    const r = await room(t);
    const file = await r.upload('attached');
    r.attach('c1', file.id);
    r.say('c1', odd);
    r.erase('c1');
    await r.restart();
    assert.ok(!r.there(file.sha), JSON.stringify(odd));
    assert.deepEqual(Object.keys(r.store.state.erased), []);
  }
});

test('#2230 a pass that ended Postbox partway is tried three times, then left, so Postbox opens', async (t) => {
  const r = await room(t);
  const file = await erased(r);
  const { version } = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const mark = join(r.dir, 'clearing-files');
  for (let i = 0; i < 2; i++) {
    writeFileSync(mark, `${version} 3`);
    await r.restart();
    assert.ok(r.there(file.sha) && existsSync(mark));
    assert.match(r.warnings.at(-1), /stopped 3 times while it cleared .*Delete .*clearing-files/);
  }
  writeFileSync(mark, `${version} 2`);
  await r.restart();
  assert.ok(!r.there(file.sha), 'the third try runs');
  assert.ok(!existsSync(mark));
});

test('#2230 another version tries a pass this one gave up on', async (t) => {
  const r = await room(t);
  const file = await erased(r);
  writeFileSync(join(r.dir, 'clearing-files'), '0.0.1 3');
  await r.restart();
  assert.ok(!r.there(file.sha));
});
