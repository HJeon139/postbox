// The one line of an Antigravity turn’s err.log that goes to Postbox (#2367): `AGY_ERROR: {…}`, which agy writes for programs
// when a turn fails, and which alone says that it ran out of quota (server/adapters/agy-errors.mjs, quotaIn). The rest of
// the log stays on the host.

import { promises as fsp } from 'node:fs';
import { REMOTE_LIMITS, TURN_FILES } from '../../../shared/remote-protocol.mjs';
import { readJson } from './cleanup-files.mjs';

/** How much of the log’s end is looked at: agy writes the line as it exits. */
const TAIL_BYTES = 64 * 1024;

/**
 * The last such line of an Antigravity turn, or null: none, another backend’s turn, or one too long to send.
 * @param {import('./daemon-constants.mjs').Daemon} d @param {string} turn @returns {Promise<string | null>}
 */
export async function agyErrorLine(d, turn) {
  if ((await readJson(d, d.p.turn(turn, TURN_FILES.start)))?.harness !== 'antigravity-cli') return null;
  const file = await fsp.open(d.p.turn(turn, TURN_FILES.err)).catch(() => null);
  if (!file) return null;
  try {
    const { size } = await file.stat();
    const tail = Buffer.alloc(Math.min(size, TAIL_BYTES));
    const { bytesRead } = await file.read(tail, 0, tail.length, size - tail.length);
    const line = tail
      .toString('utf8', 0, bytesRead)
      .split('\n')
      .findLast((l) => /^AGY_ERROR: \{.*\}\s*$/.test(l));
    return line && line.length <= REMOTE_LIMITS.messageChars ? line : null;
  } catch {
    return null; // the turn’s end goes without it
  } finally {
    await file.close();
  }
}
