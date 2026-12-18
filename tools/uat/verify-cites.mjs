// The records a verifier’s verdict cites (#483): a line of the run’s own records holding the words quoted, or a
// screenshot. A verdict with none isn’t recorded (tools/uat/review.mjs), so a finding is never judged on the tester’s
// claim or an agent’s paraphrase alone. This holds that the words are there, not that they prove the verdict.

import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

/** What a run recorded. Not findings.json or report.md, which hold the claims being judged. */
const RECORDS = /^(data\/|streams\/|transcripts\/|run\.log$|events\.jsonl$)/;
const SHOTS = /^shots\//;
/** The shortest quote that picks out an event: a handle or a word such as “Woke” is on many lines. */
const QUOTE_MIN = 12;

/** A line or a quote with JSON’s escapes undone and its spaces evened, so a quote of the decoded text matches. */
const plain = (/** @type {string} */ s) =>
  s
    .replace(/\\(["\\nt])/g, (_, c) => (c === 'n' || c === 't' ? ' ' : c))
    .replace(/\s+/g, ' ')
    .trim();

/** Where one cite points, as “file:line” or a screenshot’s file, or null when the run holds no such thing. */
function placeOf(dir, { file, line, quote }) {
  const path = posix.normalize(String(file ?? ''));
  const full = join(dir, path);
  if (SHOTS.test(path)) return existsSync(full) ? path : null;
  const words = plain(String(quote ?? ''));
  if (!RECORDS.test(path) || words.length < QUOTE_MIN || !existsSync(full)) return null;
  const text = readFileSync(full, 'utf8').split('\n')[line - 1];
  return text !== undefined && plain(text).includes(words) ? `${path}:${line}` : null;
}

/**
 * The places a verdict’s cites point to that the run’s folder really holds.
 * @param {string} dir  the run’s folder  @param {unknown} cites  as VERIFY_SCHEMA has them
 * @returns {string[]}
 */
export const citedPlaces = (dir, cites) => (Array.isArray(cites) ? cites.map((c) => placeOf(dir, c ?? {})).filter(Boolean) : []);
