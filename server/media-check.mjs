// What a file a review names is, read from its first bytes and never its name (#2219, designs/architecture/review-media.md,
// “The check”): a picture, as image-check.mjs, avif-check.mjs or svg-check.mjs reads one, or a video, by its container.
// Whether a browser can play what’s in the container, the browser says.

import { avifInfo } from './avif-check.mjs';
import { afterExtensions, afterSubBlocks, colorTable, firstGifFrame, imageInfo } from './image-check.mjs';
import { svgInfo } from './svg-check.mjs';

/** How much of a file is read to tell what it is: a picture’s metadata can come before its size. */
export const HEAD_BYTES = 5 * 1024 * 1024;

/** @typedef {{ type: string, width?: number, height?: number, moves?: boolean }} MediaInfo  moves: on a picture that can, whether it has more than one frame */

const NEITHER = 'It isn’t a PNG, JPEG, GIF, WebP, AVIF or SVG picture, or an MP4, MOV, WebM or MKV video (Postbox checks its bytes, not its name).';
const HOST_VIDEO = 'A remote host can’t send a video yet. Send a picture.';

/** @param {string} code @param {string} message */
const refusal = (code, message) => Object.assign(new Error(message), { code });

/**
 * What a file is, and a picture’s size. Throws as imageInfo does, or with code 'not-media' when it’s neither.
 * @param {Buffer} head  its first HEAD_BYTES, or all of it @param {number} size  its length @returns {MediaInfo}
 */
export function mediaInfo(head, size) {
  const video = videoType(head);
  if (video) return { type: video };
  try {
    return picture(head, size);
  } catch (e) {
    throw /** @type {any} */ (e).code === 'not-an-image' ? refusal('not-media', NEITHER) : e;
  }
}

/** The same for a file from a remote host, which sends pictures only. @param {Buffer} head @param {number} size @returns {MediaInfo} */
export function pictureInfo(head, size) {
  if (videoType(head)) throw refusal('host-video', HOST_VIDEO);
  return picture(head, size);
}

/** @param {Buffer} head @param {number} size */
function picture(head, size) {
  const svg = svgInfo(head, size);
  if (svg) return svg;
  const brands = brandsOf(head);
  // One with an avis brand holds a track of pictures (AVIF, “AVIF image sequence brand”).
  if (brands.some((b) => AVIF_BRAND.test(b))) return { ...avifInfo(head, size), moves: brands.includes('avis') };
  const info = imageInfo(head, size);
  return info.type === 'image/jpeg' ? info : { ...info, moves: MOVES[info.type](head, size) };
}

/** The brands of ISO media files that hold a video, and QuickTime’s own. One made as sound alone names itself first, and then some of these. */
const VIDEO_BRAND = /^(isom|iso[2-9]|mp4[12]|avc1|M4V[ HP]|qt {2}|dash|cmfc|3g[a-z0-9]{2}|MSNV|f4v )$/;
const AVIF_BRAND = /^avi[fs]$/;
const SOUND_BRAND = /^M4[ABP] $/;
/** Any of these says it’s a picture, though a video’s brand can be there too: AVIF and HEIC. */
const PICTURE_BRAND = /^(avi[fs]|hei[cxms]|hev[cxms]|mif1|msf1)$/;

/** The type of a video, or null for a file that isn’t one. @param {Buffer} head */
function videoType(head) {
  const brands = brandsOf(head);
  if (brands.length) return ftypType(brands);
  if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) return ebmlType(head);
  return null;
}

/** The brands in the box an ISO media file starts with (ISO 14496-12), or none for another file. @param {Buffer} head */
function brandsOf(head) {
  if (head.length < 16 || head.toString('latin1', 4, 8) !== 'ftyp') return [];
  const end = Math.min(head.readUInt32BE(0), head.length, 1024);
  /** @type {string[]} */
  const brands = [];
  // The major brand, then past its version, the ones it’s compatible with.
  for (let at = 8; at + 4 <= end; at += at === 8 ? 8 : 4) brands.push(head.toString('latin1', at, at + 4));
  return brands;
}

/** An ISO media file’s type, or null when it holds no video. @param {string[]} brands */
function ftypType(brands) {
  if (SOUND_BRAND.test(brands[0] ?? '') || brands.some((b) => PICTURE_BRAND.test(b)) || !brands.some((b) => VIDEO_BRAND.test(b))) return null;
  return brands[0] === 'qt  ' ? 'video/quicktime' : 'video/mp4';
}

/** WebM’s or Matroska’s, by the DocType in the header it starts with (RFC 8794). @param {Buffer} head */
function ebmlType(head) {
  const at = head.subarray(0, 256).indexOf(Buffer.from([0x42, 0x82]));
  // The DocType is short, so its length is one byte, with its first bit set.
  const doc = at < 0 ? '' : head.toString('latin1', at + 3, at + 3 + (head[at + 2] & 0x7f));
  return { webm: 'video/webm', matroska: 'video/x-matroska' }[doc] ?? null;
}

/** Whether a picture has more than one frame, by its type. One that can’t be told from its start counts as moving. @type {Record<string, (head: Buffer, size: number) => boolean>} */
const MOVES = {
  /** A second frame, past the first one’s color table and data. */
  'image/gif'(head, size) {
    const first = firstGifFrame(head);
    if (head[first] !== 0x2c) return false;
    const next = afterExtensions(head, afterSubBlocks(head, first + 11 + colorTable(head[first + 9])));
    return head[next] === 0x2c || (next >= head.length && size > head.length);
  },
  /** The animation flag of an extended WebP. */
  'image/webp': (head) => head.toString('latin1', 12, 16) === 'VP8X' && (head[20] & 0x02) !== 0,
  /** An acTL chunk before the image data. Each chunk is its length, its name, its data and a CRC. */
  'image/png'(head, size) {
    let at = 8;
    while (at + 8 <= head.length) {
      const name = head.toString('latin1', at + 4, at + 8);
      if (name === 'acTL') return true;
      if (name === 'IDAT') return false;
      at += head.readUInt32BE(at) + 12;
    }
    return size > head.length;
  },
};
