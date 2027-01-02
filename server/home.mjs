// Where Postbox keeps the person’s own data (#90): ~/.postbox, or where POSTBOX_HOME says, with --data winning, and a
// project’s own under <project>/.postbox/ (#47). A clone whose data/ holds conversations keeps using it
// (designs/running.md, “A clone that ran an earlier version”).
//
// Every clone, worktree and installed copy shares one default folder, so a run claims it with a lock: a second Postbox
// on the same folder would append to the same log, and delete segments the first is still writing.

import { linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { cp, mkdir, readdir, readlink, rename, rm, rmdir, symlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { publishWhole, readPid, sweepDrafts } from './lock-file.mjs';

/** The person’s Postbox folder: POSTBOX_HOME, else ~/.postbox. */
export const postboxHome = (env = process.env, home = homedir()) => (env.POSTBOX_HOME ? resolve(env.POSTBOX_HOME) : join(home, '.postbox'));

const STORE_FILE = /^(store\.json|snapshot\.json|events-\d+\.jsonl)$/;
export const LOCK = 'postbox.lock';
/** Held by the starter for as long as it runs, so no other start comes between two of its builds (server/update/starter.mjs). */
export const STARTER_LOCK = 'postbox.starter.lock';

/** Whether a folder, or the folder a link leads to, holds conversations: an event log or a snapshot. */
export function holdsStore(dir) {
  try {
    return readdirSync(dir).some((n) => STORE_FILE.test(n));
  } catch {
    return false;
  }
}

/** Whether two paths lead to the same folder, through links. */
function sameFolder(a, b) {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

/**
 * The data folder a run uses, and why: --data, else POSTBOX_HOME when it’s set, else a clone’s data/ that holds
 * conversations, else ~/.postbox. A data/ that leads to the person’s Postbox folder (the link --move-data leaves) is
 * that folder.
 * @param {{ data?: string, root: string, env?: NodeJS.ProcessEnv, home?: string }} opts  data: --data; root: the clone or installed package
 * @returns {{ dataDir: string, from: 'flag'|'clone'|'home', home: string }}  home: the person’s Postbox folder
 */
export function dataFolder({ data, root, env = process.env, home = homedir() }) {
  const own = postboxHome(env, home);
  if (data) return { dataDir: resolve(data), from: 'flag', home: own };
  const clone = join(root, 'data');
  if (!env.POSTBOX_HOME && holdsStore(clone) && !sameFolder(clone, own)) return { dataDir: clone, from: 'clone', home: own };
  return { dataDir: own, from: 'home', home: own };
}

/** Whether a process is running. EPERM means it is, as someone else. */
function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

/** @typedef {{ writeFileSync: typeof writeFileSync, linkSync: typeof linkSync, readFileSync: typeof readFileSync, rmSync: typeof rmSync }} LockIo */
const DEFAULT_LOCK_IO = { writeFileSync, linkSync, readFileSync, rmSync };

/**
 * Claims a data folder for this process, or throws when another running Postbox holds it. A lock left by a run that
 * died is taken over (takeOver, below).
 * @param {string} dataDir
 * @param {LockIo} [io]
 * @param {string} [name]  the lock: LOCK for the Postbox that has the folder, or STARTER_LOCK
 * @returns {() => void}  releases it
 */
export function lockData(dataDir, io = DEFAULT_LOCK_IO, name = LOCK) {
  mkdirSync(dataDir, { recursive: true });
  const lock = join(dataDir, name);
  for (let tries = 0; tries < 3; tries++) {
    try {
      publishWhole(io, lock, String(process.pid));
      sweepDrafts(dataDir, name); // drafts a start that died left beside the lock
      // Only this run’s lock: one another start took over meanwhile is left alone (#2027).
      return () => {
        let held = '';
        try {
          held = io.readFileSync(lock, 'utf8');
        } catch {
          // already gone
        }
        if (held.trim() === String(process.pid)) io.rmSync(lock, { force: true });
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const other = holderOf(io, lock, dataDir);
      if (other === null) continue; // released between EEXIST and read: try again
      if (alive(other) && other !== process.pid)
        throw new Error(`Another Postbox (process ${other}) is using ${dataDir}. Stop it first, or start this one with --data <another folder>.`);
      takeOver(io, lock, other);
    }
  }
  throw new Error(`Couldn’t claim ${dataDir}: ${lock} keeps coming back.`);
}

/**
 * The pid a lock holds, or null when it’s gone. Throws when it holds anything else: that proves nothing about its
 * holder, so it’s never taken for a dead one.
 * @param {LockIo} io @param {string} lock @param {string} dataDir @returns {number | null}
 */
function holderOf(io, lock, dataDir) {
  let text;
  try {
    text = io.readFileSync(lock, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  const pid = readPid(text);
  if (pid === null)
    throw new Error(
      `The lock at ${lock} is unreadable, so Postbox can’t tell whether another Postbox holds ${dataDir}. If none is running on it, remove the file and start again.`,
    );
  return pid;
}

/**
 * Removes a lock found stale, under a takeover file linked beside it the same way. Two starters can read the same dead
 * pid: the first to link `.taking` reads the lock again and removes it only while it still holds that pid, and the
 * other refuses at once, since the lock it read may already be the first one’s live lock (#2027). There’s no wait:
 * a `.taking` left by a start that died is the person’s to remove, as the message says.
 * @param {LockIo} io @param {string} lock @param {number} stale
 */
function takeOver(io, lock, stale) {
  const taking = `${lock}.taking`;
  try {
    publishWhole(io, taking, String(process.pid));
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    throw new Error(`Another Postbox start is taking over ${lock}. Try again, or remove ${taking} if none is starting.`);
  }
  try {
    if (holderOf(io, lock, dirname(lock)) === stale) io.rmSync(lock, { force: true });
  } finally {
    io.rmSync(taking, { force: true });
  }
}

/**
 * Moves a clone’s data/ to the person’s Postbox folder, when they ask (--move-data). A link is left in its place:
 * conversations recorded some folders by their full path (the demo’s project), and those still lead to the same
 * files. Refuses while a Postbox runs on it, when the Postbox folder already has files (rather than mixing two
 * stores), and when either is a link or inside the other.
 * @param {{ root: string, env?: NodeJS.ProcessEnv, home?: string }} opts
 * @returns {Promise<{ from: string, to: string, leftover: string|null }>}  leftover: the original, when the copy to
 *   another disk couldn’t remove it
 */
export async function moveData({ root, env = process.env, home = homedir() }) {
  const from = join(root, 'data');
  const to = postboxHome(env, home);
  if (sameFolder(from, to)) throw new Error(`${from} already leads to ${to}, so there’s nothing to move.`);
  const link = await readlink(from).catch(() => null);
  if (link) throw new Error(`${from} is a link to ${link}, so Postbox won’t move it. Move that folder yourself, or keep using it with --data.`);
  if (!holdsStore(from)) throw new Error(`There’s nothing to move: ${from} holds no conversations.`);
  const inside = (a, b) => {
    const r = relative(b, a);
    return r !== '' && !r.startsWith('..') && !isAbsolute(r);
  };
  if (inside(to, from) || inside(from, to)) throw new Error(`${to} and ${from} are inside one another, so Postbox can’t move one into the other.`);
  if (await readlink(to).catch(() => null)) throw new Error(`${to} is a link. Set POSTBOX_HOME to the folder it leads to, and run this again.`);
  const there = await readdir(to).catch(() => null);
  if (there?.length)
    throw new Error(`${to} already has files in it, so Postbox won’t mix the two. Move them aside first, or keep using ${from} with --data ${from}.`);
  const release = lockData(from);
  /** @type {string|null} */
  let leftover = null;
  try {
    if (there) await rmdir(to);
    await mkdir(dirname(to), { recursive: true });
    try {
      await rename(from, to);
    } catch (e) {
      if (e.code !== 'EXDEV') throw e;
      // The home folder is on another disk. The copy goes beside it and is renamed into place once whole, so a copy cut
      // short never looks like a store; the original is set aside only after that, and removed last.
      const partial = `${to}.partial`;
      await rm(partial, { recursive: true, force: true });
      await cp(from, partial, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
      await rename(partial, to);
      const old = `${from}.moved`;
      await rename(from, old);
      await rm(old, { recursive: true }).catch(() => {
        leftover = old;
      });
    }
  } catch (e) {
    release();
    throw e;
  }
  // The lock moved with the folder.
  rmSync(join(to, LOCK), { force: true });
  await symlink(to, from);
  return { from, to, leftover };
}
