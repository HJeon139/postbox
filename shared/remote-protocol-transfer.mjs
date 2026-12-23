// Files that move between Postbox and a host’s daemon a chunk at a time (#2592; designs/architecture/child-sessions.md,
// “On another computer”, and remote-hosts.md, “Postbox and the daemon”). A file larger than one line can carry, such as
// a git bundle of a project’s history, goes in chunks of CHUNK_BYTES, one in flight on a link at a time, so a running
// turn’s messages are never held behind it for longer than one chunk takes.
// - To a host: `file-put { transfer, offset, size, base64, sha256? }` writes the chunk at `offset` of the file Postbox
//   named `transfer`, of `size` bytes in all. The sender hashes as it sends, so the last chunk alone carries the file’s
//   SHA-256. `file-took { transfer, offset, next }` answers the put at
//   `offset`, and says how much the daemon holds once it’s written. A put at any other offset than that writes nothing and answers where it stands, so a link
//   that dropped goes on from there. The file is whole once the hash the daemon kept as chunks came matches it.
// - From a host: `file-read { transfer, offset, max? }` asks for the next chunk of a file the daemon recorded, which an
//   answer of its own named, of at most `max` bytes, and `file-chunk { transfer, offset, base64 }` answers it. A `max` of 0,
//   or a put with no bytes, asks where a transfer stands without moving any: Postbox sends one after an ask went
//   unanswered, so a chunk still on its way is never joined by a second.
// - A daemon that fails at any of them answers `file-gone`, never a bare `error`, so a late failure names its transfer.
// - `file-gone { transfer, why }` answers either when there’s no such transfer, it doesn’t match what it was said to
//   be, or it couldn’t be written. Nothing more of it moves.
// - `file-end { transfer }`: Postbox is done with it, either way; the daemon deletes its copy. Nothing answers it.
// A transfer is named by its id alone, never by a path, so Postbox can name only a file the daemon keeps for it. New
// without a version number, as `place` is: a daemon from before refuses them as messages it doesn’t carry.

import { fields, int, str } from './remote-protocol-checks.mjs';
import { REMOTE_LIMITS } from './remote-protocol-constants.mjs';

/** One chunk’s bytes: at 20 Mbit/s it holds a turn’s words up for about 0.14 s (review-media.md, “From a remote host”). */
export const CHUNK_BYTES = 256 * 1024;

/**
 * The largest file one transfer moves, either way: 4 GiB, the bound on a bundle (designs/architecture/child-sessions.md,
 * “On another computer”, the security rules), checked at the boundary on both ends.
 */
export const TRANSFER_MAX = 4 * 1024 ** 3;

/** Base64’s alphabet, with `=` only at the end, in RFC 4648’s padded form. */
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
/** A transfer’s id: a UUID, as randomUUID makes it on either side. It names the transfer’s files on the host. */
export const TRANSFER_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const id = (/** @type {unknown} */ v, /** @type {string} */ at) =>
  typeof v === 'string' && TRANSFER_RE.test(v) ? '' : `${at} must be a transfer’s id, a UUID.`;

/** The bytes a padded base64 string decodes to: three for each four characters, less one for each `=`. @param {string} s */
export function base64Bytes(s) {
  const padding = s.endsWith('==') ? 2 : Number(s.endsWith('='));
  return (s.length / 4) * 3 - padding;
}

/** One chunk as base64: padded, of at most CHUNK_BYTES bytes. An empty one asks, or says, where a transfer stands. @param {unknown} v @param {string} at */
function chunk(v, at) {
  if (typeof v !== 'string' || v.length % 4 !== 0 || !BASE64_RE.test(v))
    return `${at} must be a chunk’s bytes in base64, padded with = to a multiple of 4 characters.`;
  return base64Bytes(v) > CHUNK_BYTES ? `${at} must be at most ${CHUNK_BYTES} bytes.` : '';
}

const offset = (/** @type {unknown} */ v, /** @type {string} */ at) => int(v, at, 0, TRANSFER_MAX);

/** @param {unknown} v @param {string} at */
const sha256 = (v, at) => (typeof v === 'string' && SHA256_RE.test(v) ? '' : `${at} must be a SHA-256, 64 lowercase hex digits.`);

/** What a file that moves is said to be: its size and SHA-256. @param {any} m @param {string} at */
export const checkSum = (m, at) => int(m.size, `${at}.size`, 0, TRANSFER_MAX) || sha256(m.sha256, `${at}.sha256`);

/**
 * The file’s SHA-256 goes with its last chunk, and only that one, since the sender hashes as it sends: a chunk that ends
 * the file carries it, any other carries none. An empty put that asks where things stand carries none. @param {any} m
 */
function lastHasSum(m) {
  const n = base64Bytes(m.base64);
  const last = n > 0 ? m.offset + n === m.size : m.size === 0 && m.offset === 0;
  if (m.sha256 === undefined) return '';
  if (!last) return 'file-put carries the file’s SHA-256 only with its last chunk.';
  return sha256(m.sha256, 'file-put.sha256');
}

/** Postbox → daemon. @type {Record<string, (m: any) => string>} */
export const TRANSFER_ASKED = {
  'file-put': (m) =>
    fields(m, 'file-put', ['transfer', 'offset', 'size', 'base64'], ['sha256']) ||
    id(m.transfer, 'file-put.transfer') ||
    offset(m.offset, 'file-put.offset') ||
    int(m.size, 'file-put.size', 0, TRANSFER_MAX) ||
    chunk(m.base64, 'file-put.base64') ||
    (m.offset + base64Bytes(m.base64) <= m.size ? '' : 'file-put runs past the file’s size.') ||
    lastHasSum(m),
  'file-read': (m) =>
    fields(m, 'file-read', ['transfer', 'offset'], ['max']) ||
    id(m.transfer, 'file-read.transfer') ||
    offset(m.offset, 'file-read.offset') ||
    (m.max === undefined ? '' : int(m.max, 'file-read.max', 0, CHUNK_BYTES)),
  'file-end': (m) => fields(m, 'file-end', ['transfer']) || id(m.transfer, 'file-end.transfer'),
};

/** Daemon → Postbox. @type {Record<string, (m: any) => string>} */
export const TRANSFER_ANSWERS = {
  'file-took': (m) =>
    fields(m, 'file-took', ['transfer', 'offset', 'next']) ||
    id(m.transfer, 'file-took.transfer') ||
    offset(m.offset, 'file-took.offset') ||
    offset(m.next, 'file-took.next'),
  'file-chunk': (m) =>
    fields(m, 'file-chunk', ['transfer', 'offset', 'base64']) ||
    id(m.transfer, 'file-chunk.transfer') ||
    offset(m.offset, 'file-chunk.offset') ||
    chunk(m.base64, 'file-chunk.base64'),
  'file-gone': (m) =>
    fields(m, 'file-gone', ['transfer', 'why']) || id(m.transfer, 'file-gone.transfer') || str(m.why, 'file-gone.why', REMOTE_LIMITS.messageChars, 1),
};
