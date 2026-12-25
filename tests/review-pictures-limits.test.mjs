// A review’s pictures keep to REVIEW_PICTURES (#2581), each as it is: one past what a model takes is named, not sent,
// and so are those past a turn’s count or bytes, with the read_message call that returns them.

import assert from 'node:assert/strict';
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { REVIEW_PICTURES } from '../shared/limits.mjs';
import * as arrange from './arrange.mjs';
import { png } from './png.mjs';
import { imageParts, room, sized } from './review-pictures-room.mjs';

test('twelve pictures: at most REVIEW_PICTURES.count go, and the rest are named', async () => {
  const figures = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`frame-${i + 1}.png`, png(320, 180, 0, 0x20 + i * 10)]));
  const f = await room(figures, undefined, { perReview: 6 });
  // Each review asked beta as it was shown. A turn that finds both due, as one woken only after both were shown would, holds both.
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  await f.during('beta');
  const { message, ctx } = f.turnsOf('beta').at(-1);
  const { given, left } = message.pictures;
  assert.equal(given.length, REVIEW_PICTURES.count);
  assert.deepEqual(
    left.map((l) => l.name),
    ['frame-9.png', 'frame-10.png', 'frame-11.png', 'frame-12.png'],
  );
  const prompt = formatMessage(message, ctx.pathOf);
  assert.match(prompt, /Not attached, past 8 pictures or 2\.5 MB a turn: frame-9\.png, frame-10\.png, frame-11\.png, frame-12\.png/);
  assert.match(prompt, /read_message \{ id: "it_[^"]+" \} returns them/);
});

test('pictures past REVIEW_PICTURES.bytes together are named, not attached', async () => {
  const figures = { 'a.png': sized(900_000, 1), 'b.png': sized(900_000, 2), 'c.png': sized(900_000, 3), 'd.png': sized(900_000, 4) };
  const f = await room(figures);
  const { given, left } = f.asked().message.pictures;
  assert.deepEqual(
    given.map((p) => p.name),
    ['a.png', 'b.png'],
  );
  assert.ok(given.reduce((n, p) => n + p.size, 0) <= REVIEW_PICTURES.bytes);
  assert.deepEqual(
    left.map((l) => [l.name, l.why]),
    [
      ['c.png', 'room'],
      ['d.png', 'room'],
    ],
  );
});

test('a picture just under the limits goes byte for byte as it is', async () => {
  const wide = png(REVIEW_PICTURES.side, 2);
  const heavy = sized(REVIEW_PICTURES.bytes - 1024);
  for (const [name, bytes] of [
    ['wide.png', wide],
    ['heavy.png', heavy],
  ]) {
    const f = await room({ [name]: bytes });
    const [p] = f.asked().message.pictures.given;
    assert.equal(p.type, 'image/png', name);
    assert.deepEqual(await readFile(p.path), bytes, `${name} is sent unchanged`);
  }
});

test('a picture past what a model takes is named, not sent, and its turn goes on', async () => {
  const f = await room({ 'wide.png': png(REVIEW_PICTURES.side + 1, 2), 'huge.png': sized(3_800_000), 'chart.png': png(40, 30) }, undefined, {
    author: 'gamma',
  });
  const { message, ctx } = f.asked();
  assert.deepEqual(
    message.pictures.given.map((p) => p.name),
    ['chart.png'],
  );
  assert.deepEqual(
    message.pictures.left.map((l) => [l.name, l.why]),
    [
      ['wide.png', 'large'],
      ['huge.png', 'large'],
    ],
  );
  assert.match(
    formatMessage(message, ctx.pathOf),
    /\nNot sent, past what a model takes of one picture \(8,000 px on a side, or 5 MB as base64\): open each of these, of it_\w+, with your file tool before you judge it:\n- wide\.png: \/.+\.png\n- huge\.png: \/.+\.png/,
  );
  assert.equal(f.rt.store.items(f.t.id).filter((i) => i.status === 'failed').length, 0, 'no turn failed');
  // alpha reads it, which no turn of its carried: a read gives no picture its reader has.
  const out = await f.during('alpha', (c) => f.mcp(c, f.sa, 'read_message', { id: 'viz' }));
  assert.equal(imageParts(out).length, 1, 'a read gives the one a model takes');
});

test('#2581 a turn names a picture of another kind with the sentence that says to open it, the review’s id in it', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10"/></svg>');
  const f = await room({ 'plan.svg': svg, 'chart.png': png(40, 30) }, undefined, { author: 'gamma' });
  const { message, ctx } = f.asked();
  const lines = formatMessage(message, ctx.pathOf).split('\n');
  const at = lines.findIndex((l) => l.startsWith('Not sent, as models take only'));
  assert.equal(
    lines[at],
    `Not sent, as models take only PNG, JPEG, GIF and WebP: open each of these, of ${f.item().id}, with your file tool before you judge it:`,
  );
  assert.match(lines[at + 1], /^- plan\.svg: \/.+\.svg$/);
});

/** The files in a review’s folder of typed copies, or its files. @param {any} f @param {'typed' | 'files'} kind */
const reviewFiles = async (f, kind) => {
  const folder = join(f.root, 'data', 'reviews', f.t.id, `${f.item().id}.${kind}`);
  return (await readdir(folder).catch(() => [])).map((n) => join(folder, n));
};

test('a picture’s typed copy is made once and read after that', async () => {
  const f = await room({ 'chart.png': png(40, 30) }, undefined, { author: 'gamma' });
  const [p] = f.asked().message.pictures.given;
  assert.ok(p.path.includes('.typed'), 'a copy named by its type');
  // Without its source, only the copy can give it.
  for (const file of await reviewFiles(f, 'files')) await rm(file);
  const out = await f.during('alpha', (c) => f.mcp(c, f.sa, 'read_message', { id: 'viz' }));
  assert.equal(imageParts(out).length, 1);
  assert.equal(imageParts(out)[0].data, (await readFile(p.path)).toString('base64'));
});

test('an update’s new picture replaces the typed copy of the one it replaced, and keeps the others’', async () => {
  const f = await room({ 'wide.png': png(320, 180, 0, 0x40), 'kept.png': png(320, 180, 0, 0x60) });
  const [old, kept] = f.asked().message.pictures.given;
  const keptBefore = await stat(kept.path);
  await writeFile(join(f.root, 'work', 'figs', 'wide.png'), png(320, 180, 0, 0x90));
  const updated = await f.during('alpha', (c) => f.mcp(c, f.sa, 'update_block', { block: f.block(undefined, ['wide.png', 'kept.png']) }));
  assert.equal(updated.result.isError, false, updated.result.content[0].text);
  const pics = f
    .turnsOf('beta')
    .filter((g) => g.message.pictures)
    .at(-1).message.pictures;
  const [now] = pics.given;
  assert.equal(now.revision, 2);
  assert.notEqual(now.path, old.path);
  // kept.png, unchanged, isn’t sent again (the owner’s changed-only rule): its copy stays.
  assert.deepEqual(
    pics.given.map((/** @type {any} */ p) => p.name),
    ['wide.png'],
  );
  assert.deepEqual(
    pics.taken[0].earlier.map((/** @type {any} */ e) => e.name),
    ['kept.png'],
  );
  // The update’s tidy isn’t waited for: look again as each I/O step can end, a bounded number of times.
  for (let i = 0; i < 2000 && (await stat(old.path).catch(() => null)); i++) await new Promise((ok) => setImmediate(ok));
  await f.rt.store.flush();
  assert.deepEqual((await reviewFiles(f, 'typed')).sort(), [now.path, kept.path].sort(), 'the replaced picture’s copy is gone');
  assert.equal((await stat(kept.path)).ino, keptBefore.ino, 'the kept picture’s copy was never removed and made again');
});
