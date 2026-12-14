// What a review takes as an AVIF, and the size read from its header (#2219, server/avif-check.mjs;
// designs/review-media-cases.md, 3). tests/fixtures/avif holds a still and one of two frames, made with avifenc.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { HEAD_BYTES, mediaInfo, pictureInfo } from '../server/media-check.mjs';

const fixture = (/** @type {string} */ name) => readFile(new URL(`fixtures/avif/${name}`, import.meta.url));
const of = (/** @type {Buffer} */ buf) => mediaInfo(buf.subarray(0, HEAD_BYTES), buf.length);
const u32 = (/** @type {number[]} */ ...ns) => {
  const b = Buffer.alloc(4 * ns.length);
  for (const [i, n] of ns.entries()) b.writeUInt32BE(n >>> 0, 4 * i);
  return b;
};
const box = (/** @type {string} */ name, /** @type {Buffer[]} */ ...data) => {
  const body = Buffer.concat(data);
  return Buffer.concat([u32(8 + body.length), Buffer.from(name), body]);
};
const ftyp = (/** @type {string[]} */ ...brands) => box('ftyp', Buffer.from(brands[0]), u32(0), ...brands.map((b) => Buffer.from(b)));
const ispe = (/** @type {number} */ w, /** @type {number} */ h) => box('ispe', u32(0, w, h));
const meta = (/** @type {Buffer[]} */ ...sizes) => box('meta', u32(0), box('pitm', u32(0, 1)), box('iprp', box('ipco', ...sizes)));
const track = (/** @type {number} */ w, /** @type {number} */ h) => box('trak', box('tkhd', Buffer.alloc(76), u32(w * 65536, h * 65536)));
const STILL = ftyp('avif', 'mif1', 'miaf');

test('#2219 a still AVIF and a moving one are taken with their size, from a host too', async () => {
  const [still, moving] = [await fixture('still.avif'), await fixture('moving.avif')];
  assert.deepEqual(of(still), { type: 'image/avif', width: 80, height: 40, moves: false });
  assert.deepEqual(of(moving), { type: 'image/avif', width: 80, height: 40, moves: true });
  assert.deepEqual(pictureInfo(still, still.length), of(still));
});

test('#2219 an AVIF’s size is the largest its header gives: its picture’s, not a tile’s or a thumbnail’s, or its track’s', () => {
  assert.deepEqual(of(Buffer.concat([STILL, meta(ispe(20, 10), ispe(400, 300), ispe(400, 100))])), {
    type: 'image/avif',
    width: 400,
    height: 300,
    moves: false,
  });
  assert.deepEqual(of(Buffer.concat([ftyp('avis', 'iso8'), box('moov', box('mvhd'), track(0, 0), track(64, 48))])), {
    type: 'image/avif',
    width: 64,
    height: 48,
    moves: true,
  });
});

test('#2219 an AVIF turned on its side has its width and height swapped, as it’s drawn, and one turned upside down hasn’t', () => {
  const turned = (/** @type {number} */ quarters) => {
    const { width, height } = of(Buffer.concat([STILL, meta(ispe(64, 48), box('irot', Buffer.from([quarters])))]));
    return [width, height];
  };
  assert.deepEqual([0, 1, 2, 3].map(turned), [
    [64, 48],
    [48, 64],
    [64, 48],
    [48, 64],
  ]);
  assert.deepEqual(of(Buffer.concat([STILL, meta(ispe(64, 48), box('irot'))])).width, 64, 'one with nothing in it');
});

test('#2219 an AVIF past the size limits anywhere in its header is refused with its size, and one with none says so', () => {
  const big =
    (/** @type {Buffer} */ ...rest) =>
    () =>
      of(Buffer.concat([STILL, ...rest]));
  assert.throws(big(meta(ispe(9000, 10))), { code: 'too-large', message: /^It’s 9,000 × 10 px, and an image can be at most 8,192 px on a side\./ });
  assert.throws(big(meta(ispe(8000, 8000))), { code: 'too-large', message: /at most 33,554,432 px/ });
  assert.throws(big(meta(ispe(8, 8)), box('moov', track(9000, 9000))), { code: 'too-large' }, 'its track’s');
  for (const none of [[], [meta()], [meta(ispe(0, 10))], [meta(box('ispe'))], [box('meta')], [box('moov', box('trak', box('tkhd')))]])
    assert.throws(big(...none), { code: 'unreadable', message: /^It starts like an AVIF image, but its header gives no width or height/ });
});

test('#2219 an AVIF whose picture’s sizes aren’t all in the part that’s read is refused, saying so', () => {
  const late = /^It’s an AVIF image whose size comes after its first 5 MiB/;
  const pad = box('free', Buffer.alloc(HEAD_BYTES));
  assert.throws(() => of(Buffer.concat([STILL, pad, meta(ispe(9, 9))])), { code: 'unreadable', message: late });
  assert.throws(() => of(Buffer.concat([STILL, meta(ispe(9, 9), pad, ispe(9000, 9000))])), { code: 'unreadable', message: late });
});

test('#2219 HEIC and other pictures in the same container aren’t taken', () => {
  for (const brands of [
    ['heic', 'mif1'],
    ['mif1', 'heic'],
    ['msf1', 'hevc'],
  ])
    assert.throws(() => of(Buffer.concat([ftyp(...brands), meta(ispe(9, 9))])), { code: 'not-media' });
});

test('#2219 an AVIF with lengths that lie, or cut anywhere, is read or refused in Postbox’s words', async () => {
  const whole = await fixture('moving.avif');
  const read = (/** @type {Buffer} */ buf, /** @type {number} */ size) => {
    try {
      assert.equal(mediaInfo(buf, size).type, 'image/avif');
    } catch (e) {
      assert.ok(['not-media', 'unreadable', 'too-large'].includes(/** @type {any} */ (e).code), String(e));
    }
  };
  for (let at = 0; at <= whole.length; at++) {
    read(whole.subarray(0, at), at);
    read(whole.subarray(0, at), whole.length);
  }
  for (let at = 0; at + 4 <= whole.length; at++)
    for (const n of [0, 1, 7, 9, 0x7fffffff, 0xffffffff]) {
      const changed = Buffer.from(whole);
      changed.writeUInt32BE(n, at);
      read(changed, changed.length);
    }
});
