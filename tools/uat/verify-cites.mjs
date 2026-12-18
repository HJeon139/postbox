// The records a verifier’s verdict cites (#483): a line of the run’s own records holding the words quoted, or a
// screenshot, of which only that the file is there can be held. A verdict with none isn’t recorded (tools/uat/review.mjs), so a finding is never judged on the tester’s
// claim or an agent’s paraphrase alone. This holds that the words are there, not that they prove the verdict.

import { readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

/** What a run recorded. Not findings.json or report.md, which hold the claims being judged. */
const RECORDS = /^(data\/|streams\/|transcripts\/|run\.log$|events\.jsonl$)/;
// The runner’s screenshots are PNGs (driver-shots.mjs, picture-shots.mjs).
const SHOTS = /^shots\/.+\.png$/;

/** One JSON escape as the text it stands for, with a line break or tab as a space. */
function unescaped(/** @type {string} */ _, /** @type {string|undefined} */ hex, /** @type {string} */ c) {
  if (hex) return String.fromCharCode(Number.parseInt(hex, 16));
  return 'bfnrt'.includes(c) ? ' ' : c;
}

/** A line or a quote with JSON’s escapes undone and its spaces evened, so a quote of the decoded text matches. */
const plain = (/** @type {string} */ s) =>
  s
    .replace(/\\u([0-9a-fA-F]{4})|\\(["\\/bfnrt])/g, unescaped)
    .replace(/\s+/g, ' ')
    .trim();

/** Where one cite points, as “file:line” or a screenshot’s file, or null when the run holds no such thing. */
function placeOf(dir, { file, line, quote }) {
  const path = posix.normalize(String(file ?? ''));
  const full = join(dir, path);
  // A folder is no record, and reading one would throw.
  if (!statSync(full, { throwIfNoEntry: false })?.isFile()) return null;
  if (SHOTS.test(path)) return path;
  const words = plain(String(quote ?? ''));
  if (!RECORDS.test(path) || !/[\p{L}\p{N}]/u.test(words)) return null;
  const text = readFileSync(full, 'utf8').split('\n')[line - 1];
  return text !== undefined && plain(text).includes(words) ? `${path}:${line}` : null;
}

/**
 * The places a verdict’s cites point to that the run’s folder really holds.
 * @param {string} dir  the run’s folder  @param {unknown} cites  as VERIFY_SCHEMA has them
 * @returns {string[]}
 */
export const citedPlaces = (dir, cites) => (Array.isArray(cites) ? cites.map((c) => placeOf(dir, c ?? {})).filter(Boolean) : []);
