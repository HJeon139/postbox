// What an agent is woken with, when agents’ opened pictures (server/opened-pictures.mjs) come beside others: the
// person’s go first, then a review’s, and opened ones take the room that’s left.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeItem } from '../server/item-lines.mjs';
import { withAttachedPictures, withOpenedPictures } from '../server/message-pictures.mjs';
import { roomFor } from '../server/review-picture-room.mjs';
import { REMOTE_LIMITS } from '../shared/remote-protocol.mjs';
import { png } from './png.mjs';
import { room, sized } from './review-pictures-room.mjs';

const adapter = { capabilities: { promptImages: 'parts', images: true } };
const names = (/** @type {any} */ m) => (m.attachedPictures ?? []).map((/** @type {any} */ p) => p.name);

/** An upload Postbox stored, as an attachment of a message. @param {any} f @param {string} name @param {Buffer} bytes @param {boolean} [opened] */
async function upload(f, name, bytes, opened) {
  const { sha256 } = await f.rt.blobs.put(bytes);
  const id = `fi_${Math.random().toString(36).slice(2, 12)}`;
  f.rt.store.emit('file', { id, name, type: 'image/png', size: bytes.length, sha256, at: Date.now() });
  return { kind: 'file', fileId: id, name, type: 'image/png', size: bytes.length, ...(opened ? { opened } : {}) };
}

/** The message as its turn gets it: the person’s pictures, a review’s (`given`), then opened ones. @param {any} f @param {any[]} attachments @param {any[]} [given] */
async function sent(f, attachments, given) {
  const o = { adapter, hostId: null };
  const turn = { threadId: f.t.id };
  const own = await withAttachedPictures(f.rt, turn, { kind: 'input', text: 'Go.', attachments }, () => null, o);
  const both = given ? { ...own, pictures: { as: 'parts', given, left: [] } } : own;
  return withOpenedPictures(f.rt, turn, both, () => null, o);
}

test('the person’s picture goes before any an agent opened, by count and by size', async () => {
  const f = await room();
  const many = [];
  for (let i = 0; i < 8; i++) many.push(await upload(f, `shot${i}.png`, png(20 + i, 20), true));
  const byCount = names(await sent(f, [...many, await upload(f, 'mock.png', png(50, 50))]));
  assert.equal(byCount[0], 'mock.png');
  assert.equal(byCount.length, 8);
  const large = await upload(f, 'large.png', sized(2_000_000, 0x33), true);
  assert.deepEqual(names(await sent(f, [large, await upload(f, 'mock.png', sized(700_000, 0x55))])), ['mock.png']);
});

test('the person’s picture stays theirs when an agent opened the same one', async () => {
  const f = await room();
  const bytes = png(51, 50);
  const shot = await upload(f, 'shot.png', bytes, true);
  assert.deepEqual(names(await sent(f, [shot, await upload(f, 'mock.png', bytes)])), ['mock.png']);
});

test('opened pictures take only the room a review’s leave', async () => {
  const f = await room();
  const shots = [await upload(f, 'large.png', sized(1_500_000, 0x33), true), await upload(f, 'small.png', png(52, 50), true)];
  assert.deepEqual(names(await sent(f, shots, [{ name: 'chart.png', size: 1_500_000 }])), ['small.png']);
});

test('on a host, a review’s pictures that go as files get the room opened ones would take', async () => {
  const f = await room();
  const shots = [];
  for (let i = 0; i < REMOTE_LIMITS.attachments; i++) shots.push(await upload(f, `shot${i}.png`, png(60 + i, 20), true));
  const pathOf = (/** @type {any} */ a) => f.rt.assets.attachmentPath(f.t.id, a);
  const left = (/** @type {any[]} */ attachments) => roomFor({ text: 'Go.', attachments }, pathOf, { remote: true, as: 'paths' });
  assert.deepEqual(await left(shots), await left([]));
});

test('an agent that can’t see an opened picture isn’t told to ask the person for it', async () => {
  const f = await room(undefined, {});
  f.rt.memory.placement = { hostOf: () => 'h1', adapters: { get: () => ({ capabilities: {} }) } };
  const line = (/** @type {any[]} */ attachments) =>
    describeItem(f.rt.memory, { kind: 'agent', id: 'it_1', handle: 'alpha', text: 'Red now.', attachments }, f.sb, 4000, f.sb);
  const shot = await upload(f, 'page.png', png(53, 50), true);
  assert.match(line([shot]), /\[attached: page\.png/);
  assert.doesNotMatch(line([shot]), /ask the person/);
  assert.match(line([shot, await upload(f, 'mock.png', png(54, 50))]), /ask the person to paste/);
});
