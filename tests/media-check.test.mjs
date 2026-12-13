// What a file a review names is, by its bytes (#2219, server/media-check.mjs): a video by its container’s first bytes, a
// picture as tests/image-check.test.mjs holds it, read from the first HEAD_BYTES of a file of any length, and whether a
// picture moves, which reduced motion holds still.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HEAD_BYTES, mediaInfo, pictureInfo } from '../server/media-check.mjs';
import { png } from './png.mjs';

const ascii = (s) => Buffer.from(s, 'latin1');
const u16le = (...ns) => Buffer.concat(ns.map((n) => Buffer.from([n & 255, n >> 8])));
const u32be = (n) => Buffer.from([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
const u32le = (n) => Buffer.from(u32be(n)).reverse();
const ftyp = (...brands) =>
  Buffer.concat([u32be(12 + 4 * brands.length), ascii('ftyp'), ascii(brands[0]), u32be(0), ...brands.slice(1).map(ascii), Buffer.alloc(64)]);
const ebml = (doc, before = []) =>
  Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80 | (before.length + 3 + doc.length), ...before, 0x42, 0x82, 0x80 | doc.length, ...ascii(doc), ...Buffer.alloc(40)]);

const frame = (w = 4, h = 3) =>
  Buffer.concat([Buffer.from([0x2c]), u16le(0, 0, w, h), Buffer.from([0x81]), Buffer.alloc(12, 0x2c), Buffer.from([2, 2, 0x4c, 0x01, 0])]);
const DELAY = Buffer.from([0x21, 0xf9, 4, 4, 10, 0, 0, 0]);
/** A comment of at least this many bytes. */
const comment = (n) =>
  Buffer.concat([
    Buffer.from([0x21, 0xfe]),
    ...Array.from({ length: Math.ceil(n / 256) }, () => Buffer.concat([Buffer.from([255]), Buffer.alloc(255, 65)])),
    Buffer.from([0]),
  ]);
const gif = (...blocks) => Buffer.concat([ascii('GIF89a'), u16le(4, 3), Buffer.from([0, 0, 0]), ...blocks, Buffer.from([0x3b])]);
const webp = (...chunks) => {
  const body = Buffer.concat([ascii('WEBP'), ...chunks.map(([name, data]) => Buffer.concat([ascii(name), u32le(data.length), data]))]);
  return Buffer.concat([ascii('RIFF'), u32le(body.length), body]);
};
const vp8x = (flags, pad = 0) => webp(['VP8X', Buffer.from([flags, 0, 0, 0, 9, 0, 0, 4, 0, 0])], ['EXIF', Buffer.alloc(pad)]);
const segment = (marker, body) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
/** A JPEG with this many 60,000-byte segments of metadata before its size. */
const jpeg = (segments) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    ...Array.from({ length: segments }, () => segment(0xe2, Buffer.alloc(60_000))),
    segment(0xc0, Buffer.from([8, 0, 48, 0, 64, 1, 1, 0x11, 0])),
    segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from([0, 0xff, 0xd9]),
  ]);
const head = (buf) => mediaInfo(buf.subarray(0, HEAD_BYTES), buf.length);
const NEITHER = /^It isn’t a PNG, JPEG, GIF or WebP picture, or an MP4, MOV, WebM or MKV video \(Postbox checks its bytes, not its name\)\.$/;

test('#2219 a video is known by its container: MP4, QuickTime, WebM and Matroska', () => {
  assert.deepEqual(head(ftyp('isom', 'isom', 'iso2', 'avc1', 'mp41')), { type: 'video/mp4' });
  assert.deepEqual(head(ftyp('mp42')), { type: 'video/mp4' });
  assert.deepEqual(head(ftyp('M4V ', 'isom')), { type: 'video/mp4' });
  assert.deepEqual(head(ftyp('XAVC', 'XAVC', 'mp42')), { type: 'video/mp4' }, 'a camera’s own brand first');
  assert.deepEqual(head(ftyp('qt  ', 'qt  ')), { type: 'video/quicktime' });
  assert.deepEqual(head(ebml('webm')), { type: 'video/webm' });
  assert.deepEqual(head(ebml('matroska', [0x42, 0x86, 0x81, 1])), { type: 'video/x-matroska' });
});

test('#2219 another file in the same containers is no video: HEIC, AVIF, sound alone by its brand, and an unknown one', () => {
  for (const other of [
    ftyp('heic', 'mif1', 'heic'),
    ftyp('avif', 'mif1', 'iso8'),
    ftyp('avis', 'msf1', 'iso8'),
    ftyp('M4A ', 'isom', 'iso2'),
    ftyp('zzzz'),
    ebml('webmish'),
    ebml('other'),
  ])
    assert.throws(() => head(other), { code: 'not-media', message: NEITHER });
});

test('#2219 a ZIP, an SVG, HTML and an empty file are neither, naming what a review takes', () => {
  for (const s of ['PK\x03\x04', '<svg xmlns="http://www.w3.org/2000/svg"/>', '<!doctype html>', '', 'ftyp', '\x1a\x45\xdf\xa3'])
    assert.throws(() => head(ascii(s)), { code: 'not-media', message: NEITHER });
});

test('#2219 a 300 KB WebP and a JPEG whose size comes after 300 KB of metadata are taken', () => {
  assert.deepEqual(head(vp8x(0, 300_000)), { type: 'image/webp', width: 10, height: 5, moves: false });
  assert.deepEqual(head(jpeg(5)), { type: 'image/jpeg', width: 64, height: 48 });
});

test('#2219 a picture longer than the part that’s read is taken by its true length', () => {
  assert.deepEqual(head(vp8x(0, 6 * 1024 * 1024)), { type: 'image/webp', width: 10, height: 5, moves: false });
  assert.deepEqual(head(png(8, 6, 6 * 1024 * 1024)).width, 8);
  assert.throws(() => mediaInfo(vp8x(0, 1000).subarray(0, 500), 900), { code: 'unreadable' }, 'one cut short is still refused');
});

test('#2219 a JPEG or a GIF whose size isn’t in the part that’s read is refused, saying so, and never passed', () => {
  const why = (name) => ({
    code: 'unreadable',
    message: `It’s a ${name} image whose size comes after its first 5 MiB, where Postbox looks. Save it again without its metadata, then send it.`,
  });
  assert.throws(() => head(jpeg(100)), why('JPEG'));
  // A first frame past the pixel limits, behind a comment: read as its 4 × 3 screen, it would pass.
  const far = gif(comment(HEAD_BYTES), frame(65_535, 65_535));
  assert.throws(() => head(far), why('GIF'));
  assert.throws(() => mediaInfo(far, far.length), { code: 'too-large' });
});

test('#2219 a GIF, a WebP and a PNG say whether they move', () => {
  assert.equal(head(gif(frame())).moves, false);
  assert.equal(head(gif(DELAY, frame(), DELAY, frame())).moves, true);
  assert.equal(head(gif(frame(), comment(300))).moves, false, 'a comment after the only frame is no second one');
  assert.equal(head(gif(frame(), comment(HEAD_BYTES), frame())).moves, true, 'one that can’t be told counts as moving');
  assert.equal(head(vp8x(0x02)).moves, true);
  assert.equal(head(vp8x(0x10)).moves, false);
  assert.equal(head(png(4, 3)).moves, false);
  const still = png(4, 3);
  const acTL = Buffer.concat([u32be(8), ascii('acTL'), u32be(2), u32be(0), u32be(0)]);
  assert.equal(head(Buffer.concat([still.subarray(0, 33), acTL, still.subarray(33)])).moves, true);
  assert.equal(head(Buffer.concat([still, acTL])).moves, false, 'one after the image data isn’t read');
});

test('#2219 from a host only a picture is taken, and a video’s refusal says so', () => {
  assert.deepEqual(pictureInfo(png(4, 3), png(4, 3).length), { type: 'image/png', width: 4, height: 3, moves: false });
  assert.throws(() => pictureInfo(ftyp('isom'), 100), { code: 'host-video', message: 'A remote host can’t send a video yet. Send a picture.' });
  assert.throws(() => pictureInfo(ascii('PK\x03\x04'), 4), { code: 'not-an-image' });
});

test('#2219 a picture or video cut anywhere is read or refused in Postbox’s words, as the start of a longer file and as a short one', () => {
  const webpOf = vp8x(2);
  const whole = [jpeg(0), gif(DELAY, frame(), DELAY, frame()), webpOf, png(4, 3), ftyp('isom', 'mp41'), ebml('webm')];
  for (const bytes of whole)
    for (let cut = 0; cut <= bytes.length; cut++)
      // A longer file’s start is always HEAD_BYTES, which holds a WebP’s size: only a JPEG’s and a GIF’s can come later.
      for (const size of bytes === webpOf ? [cut] : [cut, bytes.length])
        try {
          assert.match(mediaInfo(bytes.subarray(0, cut), size).type, /^(image|video)\//);
        } catch (e) {
          assert.ok(['not-media', 'unreadable', 'too-large'].includes(/** @type {any} */ (e).code), `${cut} of ${size}: ${e}`);
        }
});

test('#2219 a JPEG whose size starts at the last byte that’s read says its size comes later', () => {
  const bytes = jpeg(0);
  const at = bytes.indexOf(Buffer.from([0xff, 0xc0]));
  for (let cut = at + 1; cut < at + 9; cut++)
    assert.throws(
      () => mediaInfo(bytes.subarray(0, cut), bytes.length),
      { code: 'unreadable', message: /whose size comes after its first/ },
      `cut ${cut - at} into it`,
    );
});

test('#2219 only the first 1,024 bytes of a file’s brands are read: a box that says it’s longer costs no more', () => {
  const brands = (/** @type {number} */ n) => Array.from({ length: n }, () => 'zzzz');
  assert.deepEqual(head(ftyp('zzzz', ...brands(200), 'isom')), { type: 'video/mp4' });
  assert.throws(() => head(ftyp('zzzz', ...brands(300), 'isom')), { code: 'not-media' });
});
