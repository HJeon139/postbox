// The files in a package, as npm pack writes one: a gzipped tar of plain files under package/. Anything else refuses the
// whole package (designs/architecture/live-update.md, “Unpacking”). Reading writes nothing.

import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';

const MAX_BYTES = 200 * 1024 * 1024;
const MAX_FILES = 10_000;
const BLOCK = 512;
/** What npm pack writes: its root, then parts of these characters. */
const PATH = /^package(?:\/[A-Za-z0-9._-]+)+$/;
const OCTAL = /^[0-7]+$/;

/** @typedef {{ path: string, bytes: Buffer, runs: boolean }} PackedFile  path: without package/; runs: whether it’s marked executable */

/** Why a package isn’t unpacked. @param {string} why @param {unknown} [cause] */
export const notUnpacked = (why, cause) => Object.assign(new Error(why, { cause }), { code: 'UNPACK' });

/** A header’s text field, up to its first NUL. @param {Buffer} head @param {number} at @param {number} size */
function field(head, at, size) {
  const bytes = head.subarray(at, at + size);
  const end = bytes.indexOf(0);
  return bytes.subarray(0, end === -1 ? size : end).toString('latin1');
}

/** A header’s number. @param {Buffer} head @param {number} at @param {number} size */
function number(head, at, size) {
  const text = field(head, at, size).trim();
  if (!OCTAL.test(text)) throw notUnpacked('The package has a header that can’t be read.');
  return Number.parseInt(text, 8);
}

/** One entry’s header, which has to be a plain file’s. @param {Buffer} head */
function headerOf(head) {
  const sum = head.reduce((total, byte, i) => total + (i >= 148 && i < 156 ? 32 : byte), 0);
  if (sum !== number(head, 148, 8) || field(head, 257, 6) !== 'ustar') throw notUnpacked('The package has a header that can’t be read.');
  const prefix = field(head, 345, 155);
  const path = prefix ? `${prefix}/${field(head, 0, 100)}` : field(head, 0, 100);
  if (head[156] !== 0x30) throw notUnpacked('The package has something in it that isn’t a plain file.');
  if (!PATH.test(path) || path.split('/').some((part) => part === '.' || part === '..')) throw notUnpacked('The package has a path that isn’t allowed.');
  return { path, size: number(head, 124, 12), runs: Boolean(number(head, 100, 8) & 0o100) };
}

/** Notes each path, and refuses one that another would take the place of, on a disk that ignores case too. */
function uniquePaths() {
  const files = new Set();
  /** @type {Map<string, string>} */
  const folders = new Map();
  return (/** @type {string} */ path) => {
    const key = path.toLowerCase();
    for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
      const folder = path.slice(0, end);
      const known = folders.get(folder.toLowerCase()) ?? folder;
      if (known !== folder || files.has(folder.toLowerCase())) throw notUnpacked('The package has two paths for one place.');
      folders.set(folder.toLowerCase(), folder);
    }
    if (files.has(key) || folders.has(key)) throw notUnpacked('The package has two paths for one place.');
    files.add(key);
  };
}

/** @param {Buffer} bytes  the .tgz @returns {Promise<PackedFile[]>} */
export async function packageFiles(bytes) {
  const tar = await promisify(gunzip)(bytes, { maxOutputLength: MAX_BYTES }).catch((e) => {
    throw notUnpacked('The package can’t be decompressed, or is too large.', e);
  });
  const note = uniquePaths();
  /** @type {PackedFile[]} */
  const files = [];
  let at = 0;
  for (; at + BLOCK <= tar.length && tar[at] !== 0; ) {
    const { path, size, runs } = headerOf(tar.subarray(at, at + BLOCK));
    at += BLOCK;
    if (at + size > tar.length) throw notUnpacked('The package is cut short.');
    if (files.length === MAX_FILES) throw notUnpacked('The package has too many files.');
    note(path);
    files.push({ path: path.slice('package/'.length), bytes: tar.subarray(at, at + size), runs });
    at += Math.ceil(size / BLOCK) * BLOCK;
  }
  if (tar.length - at < 2 * BLOCK || tar.subarray(at).some((byte) => byte !== 0)) throw notUnpacked('The package doesn’t end as it should.');
  return files;
}
