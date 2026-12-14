// #2230: what a review keeps on disk may name a deleted conversation’s file: its comments’ journal (#2217), its older
// texts (#2213) and its copies (#2219). Its item says how many lines the journal has, and the others’ hashes. One that
// isn’t what the item says can’t be read for names, so the recount (server/file-recount.mjs) deletes nothing.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { journalRows } from '../server/review-journal.mjs';
import { room } from './file-orphans-fixture.mjs';

const hashOf = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** A room whose c1 is deleted, with a review in c2 that keeps what `keep` writes in its folder. `keep` gives its item’s fields, from the file c1 had. */
async function reviewed(t, keep) {
  const r = await room(t);
  const file = await r.upload('attached');
  r.attach('c1', file.id);
  const folder = join(r.dir, 'reviews/c2');
  await fs.mkdir(folder, { recursive: true });
  r.store.emit('item.add', { threadId: 'c2', item: { id: 'it_r', kind: 'block', block: { type: 'review' }, ...(await keep(folder, file)) } });
  return Object.assign(r, { file, folder });
}

const comment = (words) => ({ k: 'c', t: 'th_1', a: 'person', x: words, p: { line: 1 }, on: 1 });

/** Writes a review’s journal of these comments, and gives what its item says of it. */
async function journal(folder, ...words) {
  const bytes = Buffer.concat(journalRows(words.map(comment), 0));
  await fs.writeFile(join(folder, 'it_r.jsonl'), bytes);
  return { review: { size: bytes.length, lines: words.length } };
}

test('#2230 a comment that names a file keeps it, and a whole journal that names none keeps nothing', async (t) => {
  const named = await reviewed(t, (folder, file) => journal(folder, 'first', `see /api/files/${file.id}`));
  named.erase('c1');
  await named.restart();
  assert.ok(named.there(named.file.sha));

  const none = await reviewed(t, (folder) => journal(folder, 'first', 'second'));
  none.erase('c1');
  await none.restart();
  assert.ok(!none.there(none.file.sha), none.warnings.join('\n'));
});

test('#2230 a journal with a line lost, or that’s gone, stops the pass: what it named can’t be told', async (t) => {
  const damage = {
    zeros: async (path) => {
      const bytes = await fs.readFile(path);
      bytes.fill(0, bytes.indexOf('\n') + 1, bytes.length - 1);
      await fs.writeFile(path, bytes);
    },
    short: async (path) => fs.truncate(path, (await fs.readFile(path)).indexOf('\n') + 1),
    gone: (path) => fs.rm(path),
  };
  for (const [how, act] of Object.entries(damage)) {
    const r = await reviewed(t, (folder, file) => journal(folder, 'first', `see /api/files/${file.id}`));
    await act(join(r.folder, 'it_r.jsonl'));
    r.erase('c1');
    await r.restart();
    assert.ok(r.there(r.file.sha), how);
    assert.match(r.warnings.join('\n'), /comments/, how);
  }
});

test('#2230 an older text that’s damaged or gone stops the pass, and so does a damaged copy', async (t) => {
  const text = async (folder, file) => {
    await fs.mkdir(join(folder, 'it_r.texts'));
    await fs.writeFile(join(folder, 'it_r.texts/1'), `![](/api/files/${file.id})`);
    return { past: [{ revision: 1, at: 1, sha256: hashOf(`![](/api/files/${file.id})`), threads: [] }] };
  };
  const copy = async (folder, file) => {
    await fs.mkdir(join(folder, 'it_r.files'));
    await fs.writeFile(join(folder, 'it_r.files/aa'), `<svg>${file.id}</svg>`);
    return { files: [{ name: 'a.svg', ref: 'a.svg', copy: 'aa', sha256: hashOf(`<svg>${file.id}</svg>`), size: 22, type: 'image/svg+xml' }] };
  };
  const zeros = async (path) => fs.writeFile(path, Buffer.alloc((await fs.stat(path)).size));
  for (const [how, keep, path, act] of /** @type {const} */ ([
    ['a damaged text', text, 'it_r.texts/1', zeros],
    ['a text that’s gone', text, 'it_r.texts/1', fs.rm],
    ['a damaged copy', copy, 'it_r.files/aa', zeros],
  ])) {
    const r = await reviewed(t, keep);
    await act(join(r.folder, path));
    r.erase('c1');
    await r.restart();
    assert.ok(r.there(r.file.sha), how);
  }
});

test('#2230 a copy that’s gone stops nothing: its review shows it as a file it can’t open', async (t) => {
  const r = await reviewed(t, () => Promise.resolve({ files: [{ name: 'a.png', ref: 'a.png', copy: 'aa', sha256: hashOf('a'), size: 1, type: 'image/png' }] }));
  r.erase('c1');
  await r.restart();
  assert.ok(!r.there(r.file.sha), r.warnings.join('\n'));
});
