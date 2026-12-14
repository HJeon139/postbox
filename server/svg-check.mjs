// What an SVG is, by how its text starts (#2219, designs/architecture/review-media.md, “The check”): XML in UTF-8 whose
// first element is svg in SVG’s namespace. What it holds isn’t judged here: it can have a script, so it’s drawn only
// through <img>, where a browser runs none and loads nothing it names, and its route never opens it as a page.

import { REVIEW_IMAGES } from '../shared/limits.mjs';

/** @typedef {{ type: 'image/svg+xml', width: number, height: number, moves: boolean }} SvgInfo  as a browser draws it, before a page fits it */

const NAMESPACE = 'http://www.w3.org/2000/svg';
/** What browsers draw an SVG at that gives neither a size nor a viewBox, in px. One with only a viewBox is as long at least: its units can be any size. */
const UNSIZED = { width: 300, height: 150 };
/** Each unit a length can have, in px (CSS Values, “Absolute lengths”). One relative to the page, such as %, is no size. */
const PX = /** @type {Record<string, number>} */ ({ '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 });

const ROOT = /<(?:([A-Za-z_][\w.-]*):)?svg(?=[\s/>])/y;
const ATTRIBUTE = /\s+([^\s=<>"'/]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
/** An animation of SVG’s own, of its styles, or a GIF in it. */
const MOVES = /<(?:[\w.-]+:)?(?:animate(?:Color|Motion|Transform)?|set)[\s/>]|@(?:-webkit-)?keyframes\s|data:image\/gif/;
/** The encodings an XML line can name whose ASCII is ASCII: another can hide from this check what a browser reads. */
const ENCODING = /\sencoding\s*=\s*(["'])(?:utf-?8|us-ascii|iso-8859-1|windows-1252)\1\s*(?:standalone\s*=\s*["'][a-z]+["']\s*)?\?>$/i;

/** @param {string} why */
const refused = (why) => Object.assign(new Error(`It’s an SVG, but ${why}`), { code: 'unreadable' });

/**
 * An SVG’s size, and whether it moves, or null for a file that isn’t one.
 * @param {Buffer} head  the file’s start, or all of it @param {number} size  the file’s length @returns {SvgInfo | null}
 */
export function svgInfo(head, size) {
  if (!/^(?:\xef\xbb\xbf)?\s*</.test(head.toString('latin1', 0, 1024))) return null;
  const text = head.toString('utf8').replace(/^﻿/, '');
  ROOT.lastIndex = rootAt(text);
  const root = ROOT.exec(text);
  if (!root) return null;
  if (!isUtf8(head, size) || namesAnother(text)) throw refused('its text isn’t UTF-8. Save it as UTF-8, then send it again.');
  const attributes = attributesAt(text, ROOT.lastIndex);
  const prefix = root[1];
  if (attributes.get(prefix ? `xmlns:${prefix}` : 'xmlns') !== NAMESPACE)
    throw refused(`a browser can’t tell, so it draws nothing. Add xmlns="${NAMESPACE}" to its svg element, then send it again.`);
  // One whose animation could be past the part that’s read counts as moving.
  return { type: 'image/svg+xml', ...sizeOf(attributes), moves: MOVES.test(text) || size > head.length };
}

/** Where the first element starts, past the XML line, comments, instructions and a DOCTYPE. @param {string} text */
function rootAt(text) {
  let at = 0;
  // Looked for past what opens it: a browser reads on through “<!-->”, where a comment opens and doesn’t end.
  const past = (/** @type {string} */ start, /** @type {string} */ end) => {
    const to = text.indexOf(end, at + start.length);
    return to < 0 ? text.length : to + end.length;
  };
  for (;;) {
    while (/\s/.test(text[at] ?? '')) at++;
    if (text.startsWith('<!--', at)) at = past('<!--', '-->');
    else if (text.startsWith('<?', at)) at = past('<?', '?>');
    else if (text.startsWith('<!DOCTYPE', at)) at += doctypeLength(text.slice(at));
    else return at;
  }
}

/**
 * How long a DOCTYPE is. One for an SVG with a part in [ ] is refused: it can define entities made of entities, which
 * grow without end. @param {string} text
 */
function doctypeLength(text) {
  const [whole, end] = /^<!DOCTYPE(?:[^"'[>]|"[^"]*"|'[^']*')*([[>])/.exec(text) ?? [text, ''];
  if (end === '[' && /^<!DOCTYPE\s+(?:[\w.-]+:)?svg[\s[]/.test(whole))
    throw refused(
      'its DOCTYPE defines entities, or other things of its own. Write out each &name; it defines, take out the part of it in [ ], then send it again.',
    );
  return whole.length;
}

/** Whether the part that’s read is UTF-8. A character cut at its end is no error when the file goes on. @param {Buffer} head @param {number} size */
function isUtf8(head, size) {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: size > head.length });
    return true;
  } catch {
    return false; // what fatal throws is its answer
  }
}

/** Whether the XML line names an encoding this can’t read as a browser would. @param {string} text */
function namesAnother(text) {
  const line = text.startsWith('<?xml') ? text.slice(0, text.indexOf('?>') + 2) : '';
  return /^<\?xml\s/.test(line) && line.includes('encoding') && !ENCODING.test(line);
}

/** An element’s attributes, from the end of its name. @param {string} text @param {number} from */
function attributesAt(text, from) {
  const attributes = new Map();
  ATTRIBUTE.lastIndex = from;
  for (let found = ATTRIBUTE.exec(text); found; found = ATTRIBUTE.exec(text)) attributes.set(found[1], found[2] ?? found[3]);
  return attributes;
}

/**
 * The size it’s drawn at before a page fits it: its own width and height, or one and its viewBox’s shape, or its
 * viewBox’s, made at least as long as UNSIZED. Its shape is kept within the longest side a picture can have.
 * @param {Map<string, string>} attributes
 */
function sizeOf(attributes) {
  const [w, h] = [lengthOf(attributes.get('width')), lengthOf(attributes.get('height'))];
  const box = (attributes.get('viewBox') ?? '')
    .slice(0, 200)
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [bw, bh] = box.length === 4 && box[2] > 0 && box[3] > 0 && Number.isFinite(box[2] * box[3]) ? box.slice(2) : [0, 0];
  if ((w && h) || !bw) return within(w || UNSIZED.width, h || UNSIZED.height);
  if (w) return within(w, (w * bh) / bw);
  if (h) return within((h * bw) / bh, h);
  const grown = Math.max(1, UNSIZED.width / Math.max(bw, bh));
  return within(bw * grown, bh * grown);
}

/** @param {number} width @param {number} height */
function within(width, height) {
  const scale = Math.min(1, REVIEW_IMAGES.reviewImageSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** A length in px, or 0 for none, or one that depends on the page. @param {string | undefined} value */
function lengthOf(value = '') {
  const [, n, unit] = /^\s*\+?([\d.]+(?:e[+-]?\d+)?)([a-z]*)\s*$/i.exec(value.slice(0, 64)) ?? [];
  const px = Number(n) * (PX[(unit ?? '').toLowerCase()] ?? 0);
  return Number.isFinite(px) ? px : 0;
}
