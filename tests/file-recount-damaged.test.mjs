// #2230: the recount (server/file-recount.mjs) deletes nothing when a file that names others is damaged or missing, and
// finds a name however it’s written or wherever a read cuts it.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { assetBlobs } from '../server/assets.mjs';
import { releaseErased } from '../server/erased-files.mjs';
import { room } from './file-orphans-fixture.mjs';

test('#2230 an archived turn a power cut left as zeros is damaged, not empty, so nothing is deleted', async (t) => {
  const r = await room(t);
  const file = await r.upload('attached');
  r.attach('c1', file.id);
  r.work('c2', { kind: 'change', after: { exists: true, sha256: file.sha } });
  const path = r.blobs.pathOf(await r.archive('c2'));
  writeFileSync(path, Buffer.alloc((await fs.stat(path)).size));
  r.erase('c1');
  await r.restart();
  assert.ok(r.there(file.sha));
  assert.match(r.warnings.join('\n'), /damaged/);
});

test('#2230 what a memory file or a review’s journal names past a zero is found', async (t) => {
  for (const where of ['memory/pe_1/notes.md', 'reviews/c2/it_r.jsonl']) {
    const r = await room(t);
    const file = await r.upload('attached');
    r.attach('c1', file.id);
    await fs.mkdir(join(r.dir, where, '..'), { recursive: true });
    await fs.writeFile(join(r.dir, where), `cut off\0\0\0\n${file.id}\n`);
    r.erase('c1');
    await r.restart();
    assert.ok(r.there(file.sha), where);
  }
});

test('#2230 an asset’s version that’s missing stops the pass', async (t) => {
  const r = await room(t);
  const file = await r.upload('attached');
  r.attach('c1', file.id);
  const { sha256, size } = await assetBlobs(r.dir).put(Buffer.from('a note'));
  r.store.emit('asset', { id: 'as_1', room: 'c2', name: 'a.md', created: 1 });
  r.store.emit('asset.version', { id: 'as_1', version: { v: 1, sha256, size, type: 'text/markdown', isText: true, author: 'a', at: 1, base: 0 } });
  await fs.rm(assetBlobs(r.dir).pathOf(sha256));
  r.erase('c1');
  await r.restart();
  assert.ok(r.there(file.sha));
});

test('#2230 a name is found in a reply’s archived steps, escaped in an address, and across the end of a read', async (t) => {
  const r = await room(t);
  const [steps, escaped, across] = [await r.upload('steps'), await r.upload('escaped'), await r.upload('across')];
  for (const f of [steps, escaped, across]) r.attach('c1', f.id);
  const archive = await r.put(JSON.stringify({ steps: [{ after: steps.sha }] }));
  r.say('c2', { kind: 'agent', activity: { archived: archive, count: 1 } });
  r.say('c2', { text: `file:///data/blobs%2F${escaped.sha.slice(0, 2)}%2F${escaped.sha.slice(2)}` });
  await fs.mkdir(join(r.dir, 'memory/pe_1'), { recursive: true });
  await fs.writeFile(join(r.dir, 'memory/pe_1/long.md'), `${'x'.repeat((1 << 20) - 30)}${across.sha}`);
  r.erase('c1');
  await r.restart();
  assert.deepEqual(
    [steps, escaped, across].map((f) => r.there(f.sha)),
    [true, true, true],
  );
});

test('#2230 an upload whose id isn’t of the form the recount reads keeps its file', async (t) => {
  const r = await room(t);
  const sha = await r.put('an old one');
  r.store.emit('file', { id: 'file-1', name: 'a.png', size: 1, type: 'image/png', sha256: sha, at: 1 });
  r.attach('c1', 'file-1');
  r.say('c2', { text: 'see /api/files/file-1' });
  r.erase('c1');
  await r.restart();
  assert.ok(r.there(sha));
});

test('#2230 while Postbox can’t save, nothing of an erased conversation is released: a Retry may bring it back', async (t) => {
  const r = await room(t);
  const file = await r.upload('attached');
  r.attach('c1', file.id);
  r.store.emit('file.erase', { threads: ['c1'] });
  await r.store.flush();
  let released = 0;
  const closed = { writable: false, state: r.store.state, flush: async () => {}, emit: () => released++ };
  await releaseErased(/** @type {any} */ (closed));
  assert.equal(released, 0);
});
