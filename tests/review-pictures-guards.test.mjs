// The guards on a review’s pictures (#2581), each with a test that fails without it: which turns and reads carry none,
// which files count as pictures, what a host turn is given, and how long the record of what was given grows.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { carryAttachments } from '../server/remote/attachments.mjs';
import { withReviewPictures } from '../server/review-picture-reads.mjs';
import { turnPictures, withTurnPictures } from '../server/review-pictures.mjs';

import * as arrange from './arrange.mjs';
import { png } from './png.mjs';
import { room } from './review-pictures-room.mjs';

/** What a turn of beta’s would carry now, with its record cleared. @param {any} f @param {any} message @param {any} [turn] */
function dueNow(f, message, turn = { threadId: f.t.id }) {
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  return turnPictures(f.rt, f.rt.s.sessions[f.sb.id], turn, message, { pathOf: () => null, remote: false, as: 'parts' });
}

test('a command, an attach and a summary carry no pictures: their message is the prompt as it is', async () => {
  const f = await room();
  assert.equal((await dueNow(f, { kind: 'user', text: 'Go.' }))?.given.length, 1, 'a plain message carries them');
  assert.equal(await dueNow(f, { kind: 'user', text: '/compact', slash: true }), null);
  assert.equal(await dueNow(f, { kind: 'user', text: '', attach: 'ht_1' }), null);
  assert.equal(await dueNow(f, { kind: 'user', text: 'Go.' }, { threadId: f.t.id, summarizeTo: 'it_sum' }), null);
});

test('a picture goes byte for byte as it is, at a path its type names', async () => {
  const chart = png(40, 30);
  const f = await room({ 'chart.png': chart });
  const [p] = f.asked().message.pictures.given;
  assert.match(p.path, /\.png$/, 'at a path its type names');
  assert.deepEqual(await readFile(p.path), chart);
});

/** An ISO media box. @param {string} type @param {Buffer[]} parts */
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
/** The start of an MP4: its brands, and a little of its data. */
const mp4 = Buffer.concat([box('ftyp', Buffer.from('isom'), Buffer.from([0, 0, 2, 0]), Buffer.from('isommp41')), box('mdat', Buffer.alloc(64))]);

test('a review’s video is neither given nor named as a picture', async () => {
  const f = await room({ 'chart.png': png(40, 30), 'clip.mp4': mp4 });
  assert.deepEqual(
    f.item().files.map((file) => file.type),
    ['image/png', 'video/mp4'],
    'the review holds both',
  );
  const { given, left } = f.asked().message.pictures;
  assert.deepEqual(
    given.map((p) => p.name),
    ['chart.png'],
  );
  assert.deepEqual(left, []);
});

test('a picture whose size its review never recorded isn’t sent, as it can’t be told within the limits', async () => {
  const f = await room();
  const files = f.item().files.map(({ width, height, ...rest }) => rest);
  arrange.setItem(f.rt, f.t.id, f.item().id, { files });
  const due = await dueNow(f, { kind: 'user', text: 'Go.' });
  assert.deepEqual(due.given, []);
  assert.deepEqual(
    due.left.map((l) => [l.name, l.why]),
    [['chart.png', 'undecodable']],
  );
});

test('a host turn adds no file of this computer to what its agent may read', async () => {
  const f = await room();
  const run = async (hostId) => {
    const ctx = { pathOf: () => null, readFiles: [] };
    arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
    await withTurnPictures(f.rt, f.rt.s.sessions[f.sb.id], { threadId: f.t.id }, { kind: 'user', text: 'Go.' }, ctx, {
      adapter: { capabilities: {} },
      hostId,
    });
    return ctx.readFiles;
  };
  assert.equal((await run(null)).length, 1, 'here, the picture’s file');
  assert.deepEqual(await run('h1'), []);
});

test('a later page’s read_message gets the answer as it was; the current revision by its number, and a host turn’s, get the pictures', async () => {
  const f = await room();
  // beta reads it as one that has none of its pictures: a read gives none its reader has.
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  const se = f.rt.s.sessions[f.sb.id];
  const answer = f.rt.memory.readMessage(se, { id: 'viz' });
  const read = (turn, args, o = {}) => withReviewPictures(f.rt, se, turn, { id: 'viz', ...args }, answer, o);
  assert.notEqual(await read(null, {}), answer, 'a first read gets the pictures');
  assert.equal(await read(null, { from: 40 }), answer);
  assert.equal(await read(null, { cursor: 'p2' }), answer);
  // The review’s own revision, named, is the read of it (#2731); an earlier one is review-pictures-earlier-revision.test.mjs’s.
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  assert.match((await read(null, { version: 1 })).message, /The pictures of revision 1/);
  assert.deepEqual(f.rt.store.pending.session(f.sb.id).reviewPictures[f.item().id].names, ['chart.png'], 'and they’re its reader’s, as any read’s');
  // A backend that sees a tool’s images gets them on a host too, through the host’s reply (remote/turns-tools.mjs),
  // where the host’s daemon and shim said they carry them. The first read gave them, so beta has none again first.
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  assert.equal((await read({ remote: { hostId: 'h1' } }, {}, { hostImages: true })).images?.length, 1);
});

test('a host turn names a picture it carries by its file, with its type’s extension', async () => {
  const f = await room({ chart: png(40, 30) }, { promptImages: 'paths' });
  const { message, ctx } = f.asked();
  assert.equal(message.pictures.given[0].file, 'chart.png');
  assert.deepEqual(
    (await carryAttachments(message, ctx.pathOf)).map((c) => c.name),
    ['1-chart.png'],
  );
});

test('the record of what a reviewer got keeps its newest 50 reviews', async () => {
  const f = await room();
  const older = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`it_old${i}`, { revision: 1, names: [] }]));
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: older });
  await withTurnPictures(
    f.rt,
    f.rt.s.sessions[f.sb.id],
    { threadId: f.t.id },
    { kind: 'user', text: 'Go.' },
    { pathOf: () => null, readFiles: [] },
    {
      adapter: { capabilities: { promptImages: 'parts' } },
      hostId: null,
    },
  );
  const kept = Object.keys(f.rt.s.sessions[f.sb.id].reviewPictures);
  // The 50 newest that hold and owe nothing, and the one this turn holds.
  assert.equal(kept.length, 51);
  assert.equal(kept.includes('it_old0'), false, 'the oldest went');
  assert.equal(kept.includes('it_old1'), true);
  assert.equal(kept.at(-1), f.item().id, 'the newest is the one just given');
});

test('a save that keeps the backend’s conversation, or gives it its first id, forgets no picture', async () => {
  const f = await room();
  await f.during('beta', async (ctx) => ctx.saveState({ claudeSessionId: 'c1' })); // its first
  await f.during('beta', async (ctx) => ctx.saveState({ model: 'claude-opus-5-5' })); // no conversation id in it
  await f.during('beta', async (ctx) => ctx.saveState({ claudeSessionId: 'c1' })); // the same again
  await f.during('beta');
  assert.deepEqual(
    f.turnsOf('beta').map((g) => Boolean(g.message.pictures)),
    [true, false, false, false, false],
  );
});
