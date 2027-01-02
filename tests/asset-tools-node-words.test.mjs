// An asset’s bytes that Postbox can’t read back or store (#732): the agent hears what failed and its code, in Postbox’s
// words, never Node’s message, which names the data folder’s place on this computer.

import assert from 'node:assert/strict';
import { chmod, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { blobsOf } from '../server/asset-tools.mjs';
import { setup } from './review-files-fixture.mjs';

const asRoot = process.getuid?.() === 0; // root writes in a read-only folder

test('#732: read_asset of a version whose bytes are gone says so by its code, not with the data folder’s place', async () => {
  const f = await setup();
  const wrote = await f.call('write_asset', { name: 'notes.md', text: '# notes' });
  assert.equal(wrote.isError, false, wrote.text);
  const asset = Object.values(f.store.state.assets)[0];
  await rm(blobsOf(f.rt.assets).pathOf(asset.versions[0].sha256));
  const r = await f.call('read_asset', { id: asset.id });
  assert.equal(r.isError, true, r.text);
  assert.ok(!r.text.includes(f.root), `no path of this computer: ${r.text}`);
  assert.match(r.text, / Postbox couldn’t read its bytes: ENOENT\. /);
});

test('#732: write_asset whose bytes can’t be stored says so by its code, not with the data folder’s place', { skip: asRoot }, async (t) => {
  const f = await setup();
  const blobs = join(f.store.dir, 'assets'); // where an asset’s bytes are kept (assetBlobs)
  await mkdir(blobs, { recursive: true });
  await chmod(blobs, 0o500);
  t.after(() => chmod(blobs, 0o700));
  const r = await f.call('write_asset', { name: 'notes.md', text: '# notes' });
  assert.equal(r.isError, true, r.text);
  assert.ok(!r.text.includes(f.root), `no path of this computer: ${r.text}`);
  assert.match(r.text, /^Postbox couldn’t store the bytes: EACCES\. Nothing was published/);
  assert.deepEqual(Object.keys(f.store.state.assets ?? {}), [], 'nothing was published');
});

test('#732: search_assets over a version whose bytes are gone says so by its code, not with the data folder’s place', async () => {
  const f = await setup();
  const wrote = await f.call('write_asset', { name: 'notes.md', text: '# notes on tide pools' });
  assert.equal(wrote.isError, false, wrote.text);
  const asset = Object.values(f.store.state.assets)[0];
  await rm(blobsOf(f.rt.assets).pathOf(asset.versions[0].sha256));
  const r = await f.call('search_assets', { query: 'tide' });
  assert.equal(r.isError, true, r.text);
  assert.ok(!r.text.includes(f.root), `no path of this computer: ${r.text}`);
  assert.match(r.text, new RegExp(`^Postbox couldn’t read the bytes of asset ${asset.id}, so it didn’t search: ENOENT\\.`));
});
