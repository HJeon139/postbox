// Postbox’s `read` and `ack` (#120; designs/architecture/remote-hosts.md, “Postbox and the daemon”): a log from any
// offset at the start of a line, followed (daemon-follow.mjs), and how far Postbox has applied out.jsonl, which
// cleanup.mjs keeps on disk.

import { promises as fsp } from 'node:fs';
import { TURN_FILES } from '../../../shared/remote-protocol.mjs';
import { sizeOf } from './daemon-files.mjs';
import { follow } from './daemon-follow.mjs';
import { fail, needTurn } from './daemon-reply.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn */

/** @param {Daemon} d @param {Conn} c @param {any} m */
export async function read(d, c, m) {
  const log = m.log ?? 'out';
  if (!(await needTurn(d, c, m.turn, 'read', log))) return;
  const path = d.p.turn(m.turn, log === 'in' ? TURN_FILES.in : TURN_FILES.out);
  const valid = await atLineStart(path, m.from);
  if (valid === null) {
    // Cleanup records only out.jsonl’s size. A cleared in.jsonl has nothing more at any saved offset (#2811).
    const gone = await d.cleanup.deletedSize(m.turn);
    if (gone !== null && (log === 'in' || m.from === gone)) {
      follow(d, c, m.turn, log, m.from, true, true);
      return;
    }
  }
  if (!valid) return fail(c, 'bad-offset', `${m.from} isn’t 0, the start of a line or the end of ${m.turn}’s ${log} log.`, 'read', m.turn, { log });
  follow(d, c, m.turn, log, m.from, false, true);
}

/** Whether an offset is 0, just past a \n, or the file’s size. Null for a missing log at a nonzero offset. @param {string} path @param {number} from */
async function atLineStart(path, from) {
  if (from === 0) return true;
  let fh;
  try {
    fh = await fsp.open(path, 'r');
    const { size } = await fh.stat();
    if (from === size) return true;
    if (from > size) return false;
    const b = Buffer.alloc(1);
    await fh.read(b, 0, 1, from - 1);
    return b[0] === 10;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  } finally {
    await fh?.close();
  }
}

/** @param {Daemon} d @param {Conn} c @param {any} m */
export async function ack(d, c, m) {
  if (!(await needTurn(d, c, m.turn, 'ack'))) return;
  const size = (await d.cleanup.deletedSize(m.turn)) ?? (await sizeOf(d.p.turn(m.turn, TURN_FILES.out)));
  if (m.upTo > size) return fail(c, 'bad-offset', `${m.upTo} is past the end of ${m.turn}’s log.`, 'ack', m.turn);
  // Kept in the turn folder, so a restarted daemon still knows; an ended turn’s logs may go now (cleanup.mjs).
  d.acked.set(m.turn, await d.cleanup.ack(m.turn, m.upTo));
}
