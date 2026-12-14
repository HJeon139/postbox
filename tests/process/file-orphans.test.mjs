// #2230: the recount at load keeps only what it looks for (server/file-recount.mjs), so a conversation full of hex
// doesn’t run Postbox out of memory at every start. In a process of its own, with a small heap.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDataFolder } from '../../server/data-folder.mjs';
import { eraseThreads } from '../../server/thread-erase.mjs';

test('#2230 a load with 12 MB of hex in its messages opens, and clears, in a small heap', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pb-hex-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { store, blobs } = await openDataFolder(dir);
  for (const id of ['c1', 'c2']) store.emit('thread', { id, members: [] });
  const { sha256, path } = await blobs.put(Buffer.from('attached'));
  store.emit('file', { id: 'fi_00000001', name: 'a', size: 8, type: 'x', sha256, at: 1 });
  store.emit('item.add', { threadId: 'c1', item: { id: 'it_1', kind: 'user', attachments: [{ kind: 'file', fileId: 'fi_00000001' }] } });
  for (let i = 0; i < 240; i++) store.emit('item.add', { threadId: 'c2', item: { id: `it_h${i}`, kind: 'agent', text: randomBytes(25_000).toString('hex') } });
  eraseThreads({ s: store.state, store, stopKeptJobs: async () => {}, stopMirrorFor() {} }, ['c1'], 'deleted');
  await store.close();
  const open = `const { openDataFolder } = await import(${JSON.stringify(new URL('../../server/data-folder.mjs', import.meta.url).href)});
    const { store } = await openDataFolder(${JSON.stringify(dir)}); await store.close();`;
  const run = spawnSync(process.execPath, ['--max-old-space-size=96', '--input-type=module', '-e', open], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr.slice(0, 2000));
  assert.ok(!existsSync(path), run.stderr);
});

test('#2230 a start stopped by Ctrl-C while it clears isn’t counted as one that failed', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pb-stop-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { store, blobs } = await openDataFolder(dir);
  store.emit('thread', { id: 'c1', members: [] });
  const { sha256 } = await blobs.put(Buffer.from('output'));
  store.emit('work.add', { convId: 'c1', entry: { id: 'w_1', kind: 'command', output: { sha256 } } });
  eraseThreads({ s: store.state, store, stopKeptJobs: async () => {}, stopMirrorFor() {} }, ['c1'], 'deleted');
  await store.close();
  // It stops itself at the recount’s first read of a file, so the pass is always partway.
  await mkdir(join(dir, 'memory'));
  await writeFile(join(dir, 'memory', 'notes.md'), 'x'.repeat(8 << 20));
  const open = `const { openDataFolder } = await import(${JSON.stringify(new URL('../../server/data-folder.mjs', import.meta.url).href)});
    const { syncBuiltinESMExports } = await import('node:module'); const fs = (await import('node:fs')).default;
    const read = fs.createReadStream; fs.createReadStream = (...a) => { process.kill(process.pid, 'SIGINT'); return read(...a); }; syncBuiltinESMExports();
    await openDataFolder(${JSON.stringify(dir)}); process.exit(7);`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', open], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(run.signal, 'SIGINT', `${run.status} ${run.stderr}`);
  assert.match(await readFile(join(dir, 'clearing-files'), 'utf8'), / 0$/);
});
