// The break locks (designs/architecture/remote-hosts.md, “Locks on the host”): `<start lock>.break` and
// daemon.pid.break, each held for one stale lock’s removal, and how a held lock is judged stale.

import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { DIR_MODE, FILE_MODE } from '../../../shared/remote-protocol.mjs';
import { LOCK_STALE_MS } from './daemon-constants.mjs';
import { LOCK_OWNER, lockOwnerLive, parseLockOwner } from './proc.mjs';

/** @typedef {import('./daemon-locks.mjs').LockProc} LockProc */

/**
 * Whether a held start lock (or break lock) is stale: its owner is gone, or it has had no owner record for `grace`
 * (LOCK_STALE_MS for a start lock). False if it’s gone meanwhile.
 * @param {string} lock @param {() => number} now @param {LockProc} proc @param {number} [grace]
 */
export function lockStale(lock, now, proc, grace = LOCK_STALE_MS) {
  let text;
  try {
    text = readFileSync(`${lock}/${LOCK_OWNER}`, 'utf8');
  } catch {
    try {
      return now() - statSync(lock).mtimeMs > grace;
    } catch {
      return false;
    }
  }
  return !(/** @type {boolean} */ (lockOwnerLive(parseLockOwner(text), { sameProcess: proc.sameProcess })));
}

/**
 * Takes a break lock (`<start lock>.break`, daemon.pid.break), held for one stale lock’s removal. A held one is broken
 * once its breaker is gone or its record is garbled, or once it has had no record that can be read for `grace`, never
 * while its breaker lives (designs/architecture/remote-hosts.md, “Locks on the host”). True if it’s taken; throws if it
 * can’t be made at all.
 * @param {string} brk @param {string} me @param {() => number} now @param {LockProc} proc @param {number} grace
 */
export function holdBreak(brk, me, now, proc, grace) {
  const take = () => {
    const tmp = `${brk}.new.${process.pid}`;
    rmSync(tmp, { recursive: true, force: true });
    try {
      mkdirSync(tmp, { mode: DIR_MODE });
      writeFileSync(`${tmp}/${LOCK_OWNER}`, me, { mode: FILE_MODE });
      renameSync(tmp, brk);
      return true;
    } catch (e) {
      if (e.code === 'EEXIST' || e.code === 'ENOTEMPTY') return false;
      throw e;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  };
  if (take()) return true;
  if (!lockStale(brk, now, proc, grace)) return false;
  const aside = `${brk}.gone.${process.pid}`;
  rmSync(aside, { recursive: true, force: true });
  try {
    renameSync(brk, aside);
  } catch {
    return false;
  }
  if (!lockStale(aside, now, proc, grace)) {
    try {
      renameSync(aside, brk);
    } catch {}
  }
  rmSync(aside, { recursive: true, force: true });
  return take();
}
