// What of an Antigravity turn’s err.log goes to Postbox: `AGY_ERROR: {…}` (#2367), which agy writes for programs when a
// turn fails, and which alone says that it ran out of quota (server/adapters/agy-errors.mjs, quotaIn); and the line that
// says agy couldn’t use Auto and went on in its default mode (#2889, shared/agy-fell-back.mjs), which agy writes as it
// starts. The rest of the log stays on the host.

import { promises as fsp } from 'node:fs';
import { fellBackLine } from '../../../shared/agy-fell-back.mjs';
import { REMOTE_LIMITS, TURN_FILES } from '../../../shared/remote-protocol.mjs';
import { readJson } from './cleanup-files.mjs';

/** How much of the log’s end is looked at: agy writes the line as it exits. */
const TAIL_BYTES = 64 * 1024;

/**
 * The log’s lines that go to Postbox, one to a line, or null: none, another backend’s turn, or too long to send. The
 * error line is the last in the log’s end; the fall-back line is the first in its start, where agy writes it.
 * @param {import('./daemon-constants.mjs').Daemon} d @param {string} turn @returns {Promise<string | null>}
 */
export async function agyErrorLine(d, turn) {
  if ((await readJson(d, d.p.turn(turn, TURN_FILES.start)))?.harness !== 'antigravity-cli') return null;
  const file = await fsp.open(d.p.turn(turn, TURN_FILES.err)).catch(() => null);
  if (!file) return null;
  try {
    const { size } = await file.stat();
    const part = async (/** @type {number} */ at) => {
      const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
      const { bytesRead } = await file.read(buf, 0, buf.length, at);
      return buf.toString('utf8', 0, bytesRead);
    };
    const error = (await part(Math.max(0, size - TAIL_BYTES))).split('\n').findLast((l) => /^AGY_ERROR: \{.*\}\s*$/.test(l));
    const fell = fellBackLine(await part(0));
    // The whole field has one limit (ended.error, REMOTE_LIMITS.messageChars). The fall-back line goes first, so the end of
    // stderr the laptop keeps (4000 characters) holds the quota line, which decides when the agent tries again. When both
    // don’t fit, the quota line goes alone, whole.
    const max = REMOTE_LIMITS.messageChars;
    const fits = (/** @type {string | null | undefined} */ l) => (l && l.length <= max ? l : null);
    const both = fell && error ? `${fell}\n${error}` : null;
    return fits(both) ?? fits(error) ?? fits(fell) ?? null;
  } catch {
    return null; // the turn’s end goes without it
  } finally {
    await file.close();
  }
}
