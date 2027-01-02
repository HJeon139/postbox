// The paths Postbox gives an agent for pictures and files are short enough to copy: an agent that opens one from a
// script it writes types the whole path again, and mistyped names made of a hash.

import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { CODEX_CAPABILITIES } from '../server/adapters/codex.mjs';
import { formatMessage } from '../server/adapters/guide.mjs';
import { tidyTyped } from '../server/review-picture-grants.mjs';
import { png } from './png.mjs';
import { FIRST, OLD, revisedRoom, SECOND, textOf } from './review-pictures-revised-room.mjs';
import { room } from './review-pictures-room.mjs';

/** What alpha’s read of the review says. @param {any} f @param {any} [args] */
const read = (f, args = {}) =>
  f.during('alpha', async (/** @type {any} */ c) => {
    const out = await f.mcp(c, f.sa, 'read_message', { id: 'viz', ...args });
    c.text('Read.');
    return textOf(out);
  });
/** The path each picture is given at, by its name. @param {string} said @returns {Record<string, string>} */
const pathsIn = (said) => Object.fromEntries([...said.matchAll(/^- (\S+): (\/.+)$/gm)].map((m) => [m[1], m[2]]));
const byGamma = { author: 'gamma' };

test('a review’s pictures are given to Codex at short numbered names, with the read that gives the paths again', async () => {
  const same = png(40, 30);
  const f = await room({ 'a.png': same, 'b.png': png(41, 30), 'again.png': same }, CODEX_CAPABILITIES, byGamma);
  const said = await read(f);
  const paths = pathsIn(said);
  assert.deepEqual(Object.values(paths).map((p) => basename(p)), ['1-1.png', '1-2.png', '1-1.png'], said); // biome-ignore format: one line
  for (const p of Object.values(paths)) assert.doesNotMatch(p.slice(f.root.length), /[0-9a-f]{12}|[\w-]{16}/, 'no long random part');
  assert.deepEqual(await readFile(paths['b.png']), png(41, 30));
  assert.match(
    said,
    /exactly as it’s written.* If one isn’t found, read_message \{ id: "it_\w+", pictures: \["a\.png","b\.png","again\.png"\] \} gives the paths again\./,
  );
});

test('a picture replaced in a later revision has a path of its own, and the earlier one still opens what it was', async () => {
  const f = await revisedRoom(CODEX_CAPABILITIES, byGamma);
  const now = pathsIn(await read(f, { pictures: ['chart.png'] }));
  const said = await read(f, { version: 1, pictures: ['chart.png', 'old.png'] });
  const then = pathsIn(said);
  assert.deepEqual([basename(now['chart.png']), basename(then['chart.png']), basename(then['old.png'])], ['2-1.png', '1-1.png', '1-2.png']);
  assert.match(said, /version: 1, pictures: \["chart\.png","old\.png"\] \} gives the paths again\./);
  assert.deepEqual(await Promise.all([now['chart.png'], then['chart.png'], then['old.png']].map((p) => readFile(p))), [SECOND, FIRST, OLD]);
});

test('a picture the review no longer keeps leaves its number unused, so no path comes to mean another picture', async () => {
  const f = await revisedRoom(CODEX_CAPABILITIES, byGamma);
  const item = f.rt.store.item(f.t.id, f.item().id);
  item.pastFiles = item.pastFiles.filter((/** @type {any} */ x) => x.name !== 'chart.png');
  const paths = pathsIn(await read(f, { version: 1, pictures: ['old.png'] }));
  assert.equal(basename(paths['old.png']), '1-2.png');
});

test('tidying keeps the current revision’s copies, and removes earlier ones and those an older Postbox named by hash', async () => {
  const f = await revisedRoom(CODEX_CAPABILITIES, byGamma);
  const { 'chart.png': kept } = pathsIn(await read(f, { pictures: ['chart.png'] }));
  await read(f, { version: 1, pictures: ['chart.png'] });
  await f.idle();
  await writeFile(join(dirname(kept), `${'ab12'.repeat(8)}.png`), 'x');
  await tidyTyped(f.rt.store, f.t.id, f.item().id);
  assert.deepEqual(readdirSync(dirname(kept)), ['2-1.png']);
});

test('deleting a conversation removes its reviews’ copies, those an older Postbox named by hash too', async () => {
  const f = await revisedRoom(CODEX_CAPABILITIES, byGamma);
  const { 'chart.png': path } = pathsIn(await read(f, { pictures: ['chart.png'] }));
  const old = join(dirname(path), `${'ab12'.repeat(8)}.png`);
  await writeFile(old, 'x');
  const folder = dirname(dirname(path));
  f.rt.deleteThread(f.t.id);
  for (let i = 0; i < 2000 && [folder, `${folder}.erased`].some((p) => existsSync(p)); i++) await new Promise((ok) => setImmediate(ok));
  assert.deepEqual([folder, `${folder}.erased`, old, path].filter((p) => existsSync(p)), []); // biome-ignore format: one line
});

test('a picture’s path ends in its checked type’s extension, whatever its file was called', async () => {
  const f = await room({ 'photo.txt.jpg': png(40, 30) }, CODEX_CAPABILITIES, byGamma);
  assert.equal(basename(pathsIn(await read(f))['photo.txt.jpg']), '1-1.png');
  const { sha256 } = await f.rt.blobs.put(png(44, 30));
  f.rt.store.emit('file', { id: 'fi_ab12cd34', name: 'mock.html', type: 'image/png', size: 1, sha256, at: 1 });
  f.rt.store.emit('file', { id: 'fi_ef56gh78', name: 'Makefile', type: '', size: 1, sha256, at: 1 });
  const at = (/** @type {string} */ fileId) => basename(f.rt.assets.attachmentPath(f.t.id, { kind: 'file', fileId }));
  assert.deepEqual([at('fi_ab12cd34'), at('fi_ef56gh78')], ['fi_ab12cd34.png', 'fi_ef56gh78']);
});

test('a message’s attachment is given at its upload’s short id, and one with no such id at its hash', async () => {
  const f = await room(undefined, CODEX_CAPABILITIES);
  const bytes = png(44, 30);
  const { sha256 } = await f.rt.blobs.put(bytes);
  const at = (/** @type {string} */ id) => {
    f.rt.store.emit('file', { id, name: 'mock.png', type: 'image/png', size: bytes.length, sha256, at: 1 });
    return f.rt.assets.attachmentPath(f.t.id, { kind: 'file', fileId: id, name: 'mock.png' });
  };
  const [one, two, odd] = [at('fi_ab12cd34'), at('fi_ef56gh78'), at('../../x')];
  assert.deepEqual([one, two, odd].map((p) => basename(p)), ['fi_ab12cd34.png', 'fi_ef56gh78.png', `${sha256}.png`]); // biome-ignore format: one line
  assert.equal(new Set([one, two, odd].map((p) => dirname(p))).size, 1);
  for (const p of [one, two, odd]) assert.deepEqual(await readFile(p), bytes);
  assert.ok(existsSync(one));
});

test('a turn that gives pictures as files says how to get a path again, and one that sends them as images doesn’t', async () => {
  const said = async (/** @type {any} */ capabilities) => {
    const f = await room(undefined, capabilities);
    return formatMessage(f.asked().message, (/** @type {any} */ a) => f.rt.assets.attachmentPath(f.t.id, a));
  };
  assert.match(
    await said({}),
    /\.typed\/1-1\.png\nGive each path exactly as it’s written\. If one isn’t found, check it against the one above and try again\./,
  );
  assert.doesNotMatch(await said(undefined), /Give each path/);
});
