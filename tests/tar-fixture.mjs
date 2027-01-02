// A small tar maker for the unpacker’s tests, which npm can’t be asked to do wrong (server/update/unpack.mjs).

import { gzipSync } from 'node:zlib';

/** @typedef {{ name: string, body?: string | Buffer, type?: string, mode?: number, prefix?: string, size?: string, link?: string, spoil?: boolean }} Entry */

/** One entry, header and body. @param {Entry} o */
function entry({ name, body = '', type = '0', mode = 0o644, prefix = '', size, link = '', spoil = false }) {
  const bytes = Buffer.from(body);
  const head = Buffer.alloc(512);
  const put = (/** @type {string} */ s, /** @type {number} */ at) => head.write(s, at);
  put(name, 0);
  put(`${mode.toString(8).padStart(6, '0')} \0`, 100);
  put(size ?? `${bytes.length.toString(8).padStart(11, '0')} `, 124);
  put(type, 156);
  put(link, 157);
  put('ustar\x0000', 257);
  put(prefix, 345);
  head.fill(' ', 148, 156);
  const sum = head.reduce((a, b) => a + b, 0) + (spoil ? 1 : 0);
  put(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return Buffer.concat([head, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512)]);
}

/** A package as npm pack would write it, were these its files. @param {Entry[]} entries @param {{ end?: Buffer }} [o] */
export const pack = (entries, { end = Buffer.alloc(1024) } = {}) => gzipSync(Buffer.concat([...entries.map(entry), end]));

/** The files every build has. @param {string} [version] @param {object} [more]  more of its package.json */
export const build = (version = '5.93.0', more = {}) => [
  { name: 'package/package.json', body: JSON.stringify({ name: 'postbox', version, type: 'module', ...more }) },
  { name: 'package/bin/postbox.mjs', body: '// the command\n', mode: 0o755 },
];
