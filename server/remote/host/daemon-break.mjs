// The break locks (designs/architecture/remote-hosts.md, “Locks on the host”): `<start lock>.break` and
// daemon.pid.break, each held for one stale lock’s removal, how a held lock is judged stale, and how a start lock or
// break lock is placed whole.

import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DIR_MODE, FILE_MODE } from '../../../shared/remote-protocol.mjs';
import { LOCK_STALE_MS } from './daemon-constants.mjs';
import { LOCK_OWNER, lockOwnerLive, parseLockOwner } from './proc.mjs';

/** @typedef {import('./daemon-locks.mjs').LockProc} LockProc */

/**
 * Whether a held start lock (or break lock) is stale: its owner is known gone, or it has had no owner record for
 * `grace` (LOCK_STALE_MS for a start lock). False if it’s gone meanwhile.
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
  // Stale only once its owner is known gone: one that can’t be told is waited for, as the attach waits for any held lock (#1606).
  return lockOwnerLive(parseLockOwner(text), { sameProcess: proc.sameProcess }) === false;
}

/**
 * Takes a break lock (`<start lock>.break`, daemon.pid.break), held for one stale lock’s removal. A held one is broken
 * only once it’s stale (lockStale): set aside under a name of its own and judged again there, then removed if stale.
 * A live one, taken meanwhile, stays aside and still holds the lock, so one that takes the name lets go if another’s
 * is aside (heldAside). Nothing is put back (designs/architecture/remote-hosts.md, “Locks on the host”). True if it’s
 * taken; throws if it can’t be made at all.
 * @param {string} brk @param {string} me @param {() => number} now @param {LockProc} proc @param {number} grace
 */
export function holdBreak(brk, me, now, proc, grace) {
  if (!placeLock(brk, me)) {
    if (!lockStale(brk, now, proc, grace)) return false;
    const aside = setAside(brk);
    if (aside && !asideStale(aside, now, proc, grace)) return false;
    if (aside) removeStale(aside);
    if (!placeLock(brk, me)) return false;
  }
  if (!heldAside(brk, me, now, proc, grace)) return true;
  dropBreak(brk, me);
  return false;
}

/**
 * Drops a break lock taken with `me`, wherever it is: at its name, or set aside by a breaker that found the lock there
 * stale a moment before this one took it. The one at its name is set aside first, as a breaker would: if another’s was
 * there by then, it stays aside, theirs, and only ours is removed.
 * @param {string} brk @param {string} me
 */
export function dropBreak(brk, me) {
  if (owner(brk) === me) setAside(brk);
  for (const aside of asides(brk)) if (owner(aside) === me) removeOwn(brk, aside);
}

/**
 * Removes this process’s own break lock set aside. One that can’t be removed is moved to `<brk>.free.*`, where no
 * breaker judges it: aside, it would hold the lock for as long as this process lives.
 * @param {string} brk @param {string} aside
 */
function removeOwn(brk, aside) {
  try {
    rmSync(aside, { recursive: true, force: true });
  } catch {
    try {
      renameSync(aside, `${brk}.free.${randomUUID()}`);
    } catch {
      // Gone meanwhile, or its folder can’t be written: nothing more can be done from here.
    }
  }
}

/**
 * Makes a start lock or break lock whole beside its name, with its record, and renames it in, which fails while one
 * with anything in it is there (rename(2) replaces an empty folder), so it’s never seen without a record (#2812): true
 * if it’s placed; throws if it can’t be made at all. A taker stalled before the rename holds nothing yet, so no other
 * can find its lock without a record and break it.
 * @param {string} lock @param {string} me
 */
export function placeLock(lock, me) {
  const tmp = `${lock}.new.${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  try {
    mkdirSync(tmp, { mode: DIR_MODE });
    writeFileSync(`${tmp}/${LOCK_OWNER}`, me, { mode: FILE_MODE });
    renameSync(tmp, lock);
    return true;
  } catch (e) {
    if (e.code === 'EEXIST' || e.code === 'ENOTEMPTY') return false;
    throw e;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Sets the break lock aside under a name of its own: that name, or null if it was gone. Nothing but this rename ever
 * writes to that name, so what’s aside stays as it was judged until it’s removed.
 * @param {string} brk
 */
function setAside(brk) {
  const aside = `${brk}.gone.${randomUUID()}`;
  try {
    renameSync(brk, aside);
    return aside;
  } catch {
    // Gone meanwhile: dropped by its breaker, or set aside by another.
    return null;
  }
}

/**
 * Whether a break lock set aside holds another’s live record, so the lock is still theirs. Stale ones are removed: one
 * aside never changes, so it stays stale.
 * @param {string} brk @param {string} me @param {() => number} now @param {LockProc} proc @param {number} grace
 */
function heldAside(brk, me, now, proc, grace) {
  for (const aside of asides(brk)) {
    if (owner(aside) === me) continue;
    if (!asideStale(aside, now, proc, grace)) return true;
    removeStale(aside);
  }
  return false;
}

/**
 * Whether a break lock set aside holds nothing: it’s stale (lockStale), or it has no record. Every break lock is placed
 * with its record and set aside whole, so one aside without a record is one a remover was killed partway through
 * removing (#2812), not one being made. A record that’s there but can’t be read is judged by lockStale, by its age.
 * @param {string} aside @param {() => number} now @param {LockProc} proc @param {number} grace
 */
function asideStale(aside, now, proc, grace) {
  return noRecord(aside) || lockStale(aside, now, proc, grace);
}

/** Whether a lock has no owner record at all: not one that’s there but can’t be read. @param {string} lock */
function noRecord(lock) {
  try {
    statSync(`${lock}/${LOCK_OWNER}`);
    return false;
  } catch (e) {
    return e.code === 'ENOENT';
  }
}

/**
 * Removes a stale break lock set aside. One that can’t be removed is left: it stays stale, so it holds nothing, and a
 * throw here would leave this process’s own break lock at its name, live, while it tries again.
 * @param {string} aside
 */
function removeStale(aside) {
  try {
    rmSync(aside, { recursive: true, force: true });
  } catch {
    // Left aside, stale: the next breaker passes it as this one does.
  }
}

/** The break locks set aside, by a breaker here or the install script (`<brk>.gone.*`). @param {string} brk */
function asides(brk) {
  const [dir, prefix] = [dirname(brk), `${basename(brk)}.gone.`];
  try {
    return readdirSync(dir)
      .filter((n) => n.startsWith(prefix))
      .map((n) => join(dir, n));
  } catch {
    // Its folder is gone, and every lock in it.
    return [];
  }
}

/** A lock’s owner record, or null if it has none that can be read. @param {string} lock */
function owner(lock) {
  try {
    return readFileSync(`${lock}/${LOCK_OWNER}`, 'utf8');
  } catch {
    // None yet, or gone: either way not one this process holds.
    return null;
  }
}
