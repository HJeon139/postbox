// A release of Postbox as its signed statement gives it: the version, the data format and the package’s digest, each
// signed (#2964; designs/architecture/live-update.md, “What proves a download is ours”).

import { createHash } from 'node:crypto';
import { POSTBOX_RELEASE, SIGSTORE } from './release-source.mjs';
import { signedStatement, unverified } from './signed-statement.mjs';

/** @typedef {{ version: string, format: number, file: string, sha256: string }} Release */

/** The package’s name: postbox-<version>-format<DATA_FORMAT>.tgz. */
const PACKAGE = /^postbox-((?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5}))-format([1-9]\d{0,5})\.tgz$/;
const DIGEST = /^[0-9a-f]{64}$/;

/**
 * The release a signed statement is of. Throws UNVERIFIED unless this repository’s release workflow signed it on main.
 * @param {string} text  postbox.sigstore.json @param {{ trust?: import('./signed-statement.mjs').Trust }} [o]  trust: tests pass their own keys
 * @returns {Release}
 */
export function readRelease(text, { trust = SIGSTORE } = {}) {
  const { subject } = signedStatement(text, { trust, from: POSTBOX_RELEASE });
  const [only] = Array.isArray(subject) && subject.length === 1 ? subject : [];
  const name = typeof only?.name === 'string' ? PACKAGE.exec(only.name) : null;
  const sha256 = only?.digest?.sha256;
  if (!name || typeof sha256 !== 'string' || !DIGEST.test(sha256)) throw unverified('The release’s statement doesn’t name exactly one package of Postbox.');
  return { version: name[1], format: Number(name[2]), file: name[0], sha256 };
}

/** The version a statement says it is of, which nothing proves, or null. @param {string} text */
export function claimedVersion(text) {
  try {
    const { subject } = JSON.parse(Buffer.from(JSON.parse(text).dsseEnvelope.payload, 'base64').toString('utf8'));
    return PACKAGE.exec(subject[0].name)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Whether these bytes are the release’s package. @param {Release} release @param {Buffer} bytes */
export const isPackageOf = (release, bytes) => createHash('sha256').update(bytes).digest('hex') === release.sha256;
