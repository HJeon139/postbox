// One heavy suite at a time on this machine: Playwright, the integration or the process tests (designs/developing.md,
// “Running the gate”; designs/engineering-practices.md, “How `npm run check` runs”). A slot is a file naming the pid
// that holds it, so a run that’s killed holds nothing.
//
//   node tools/heavy-lock.mjs <label> -- <command> [args…]   runs the command holding a slot, and exits with its code

import { spawn } from 'node:child_process';
import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** POSTBOX_HEAVY_DIR keeps the slots shared when npm run check gives its test stages a TMPDIR of their own (#797). */
export const SLOT_DIR = process.env.POSTBOX_HEAVY_DIR || join(tmpdir(), 'postbox-heavy');

/** Whether a process runs: signal 0 checks without sending anything. @param {number} pid */
export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM';
  }
}

/** A file’s JSON, or null where it’s missing or damaged. */
function read(/** @type {string} */ path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/** A slot’s holder, or null where it’s free: no file, one damaged, or one whose pid has exited. */
function holder(/** @type {string} */ path, /** @type {(pid: number) => boolean} */ alive) {
  const h = read(path);
  return Number.isInteger(h?.pid) && alive(h.pid) ? h : null;
}

/** A slot’s file: its live holder or null, and whether a file is there to clear, one damaged or naming an exited pid. */
function slotAt(/** @type {string} */ path, /** @type {(pid: number) => boolean} */ alive) {
  let h;
  try {
    h = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    return { holder: null, there: /** @type {NodeJS.ErrnoException} */ (e).code !== 'ENOENT' };
  }
  return { holder: Number.isInteger(h?.pid) && alive(h.pid) ? h : null, there: true };
}

/** The slots’ live holders, and the free slots, each with whether its file is there to clear first. */
function look(/** @type {string} */ dir, /** @type {number} */ slots, /** @type {(pid: number) => boolean} */ alive) {
  /** @type {{ pid: number, label: string }[]} */
  const held = [];
  /** @type {{ path: string, there: boolean }[]} */
  const free = [];
  for (let i = 0; i < slots; i++) {
    const path = join(dir, `slot-${i}.json`);
    const { holder, there } = slotAt(path, alive);
    if (holder) held.push(holder);
    else free.push({ path, there });
  }
  return { held, free };
}

/**
 * Links this run’s file into the first free slot it can, and returns that slot, or null where others took them all
 * first. A slot is cleared only when the look found a file there: an empty one is only linked, which fails if another
 * run took it since. Two runs that both think they’re next, as a copy of this tool from before the order does, can
 * still both clear a crashed holder’s slot and both take it: then one more suite runs than the slots allow, the cost of
 * a lock with no daemon.
 */
function take(/** @type {{ path: string, there: boolean }[]} */ free, /** @type {string} */ mine) {
  for (const { path, there } of free) {
    if (there) rmSync(path, { force: true });
    try {
      linkSync(mine, path);
      return path;
    } catch {
      // another run took it between the look and the link
    }
  }
  return null;
}

/** A waiter that hasn’t renewed its file for this many polls has stopped waiting, whatever its pid says. */
const STALE_POLLS = 10;

/**
 * How many runs still waiting have waited longer than this one. Each waiter renews its own file, `.<pid>.json`, at every
 * look, with its `since` and the time of that look, its `seen`. A file whose pid has exited is removed, and one not
 * renewed within `stale` ms counts for nothing, so a waiter that was killed, or whose pid now belongs to another
 * process, holds up nobody for long. Runs that began in the same millisecond go by pid.
 * @param {{ pid: number, since: string, seen: string }} me
 */
function waitingAhead(/** @type {string} */ dir, me, /** @type {(pid: number) => boolean} */ alive, /** @type {number} */ stale) {
  let ahead = 0;
  for (const name of readdirSync(dir)) {
    if (!/^\.\d+\.json$/.test(name)) continue;
    const w = read(join(dir, name));
    if (!Number.isInteger(w?.pid) || w.pid === me.pid) continue;
    if (!alive(w.pid)) {
      rmSync(join(dir, name), { force: true });
      continue;
    }
    const fresh = Date.parse(me.seen) - Date.parse(w.seen) <= stale;
    if (fresh && typeof w.since === 'string' && (w.since < me.since || (w.since === me.since && w.pid < me.pid))) ahead++;
  }
  return ahead;
}

/** Writes a waiter’s file whole beside it and moves it into place, so a run reading it never sees half of one. */
function renew(/** @type {string} */ mine, /** @type {object} */ waiter) {
  writeFileSync(`${mine}.new`, JSON.stringify(waiter));
  renameSync(`${mine}.new`, mine);
}

/**
 * Removes a waiter’s file when a signal ends the run while it waits, then lets the signal end it as before: with no
 * other listener, it sends the signal again. Returns the function that stops listening.
 */
function leaveOnSignal(/** @type {string} */ mine) {
  const offs = /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP']).map((s) => {
    const leave = () => {
      rmSync(mine, { force: true });
      process.off(s, leave);
      if (!process.listenerCount(s)) process.kill(process.pid, s);
    };
    process.on(s, leave);
    return () => process.off(s, leave);
  });
  return () => {
    for (const off of offs) off();
  };
}

/**
 * Takes a slot, waiting `every` ms at a time until one is free, and returns the function that lets it go. The slot’s
 * file is written whole beside it, then linked into place, which fails if another run got there first.
 * @param {{ label: string, dir?: string, slots?: number, pid?: number, alive?: (pid: number) => boolean,
 *   log?: (m: string) => void, sleep?: () => Promise<void>, every?: number, stale?: number, now?: () => Date }} o
 * @returns {Promise<() => void>}
 */
export async function acquire({
  label,
  dir = SLOT_DIR,
  slots = Number(process.env.POSTBOX_HEAVY_SLOTS) || 1,
  pid = process.pid,
  alive = isAlive,
  log = (m) => process.stderr.write(`${m}\n`),
  every = 1000,
  stale = STALE_POLLS * every,
  now = () => new Date(),
  sleep = () => new Promise((ok) => setTimeout(ok, every)),
}) {
  mkdirSync(dir, { recursive: true });
  const mine = join(dir, `.${pid}.json`);
  const since = now().toISOString();
  const stop = leaveOnSignal(mine);
  let said = -1; // the number ahead when it last said so
  try {
    for (;;) {
      const seen = now().toISOString();
      renew(mine, { pid, label, since, seen });
      // Who is ahead is counted before the slots are looked at: a run ahead that takes a slot in between still has its
      // own file at the count, or holds the slot at the look, so this run can’t take it too.
      const ahead = waitingAhead(dir, { pid, since, seen }, alive, stale);
      const { held, free } = look(dir, slots, alive);
      const path = ahead < free.length ? take(free, mine) : null;
      if (path)
        return () => {
          if (holder(path, () => true)?.pid === pid) unlinkSync(path);
        };
      if (said !== ahead)
        log(
          `Waiting for a heavy-suite slot (${held.length} of ${slots} in use${held.map((h) => `${h === held[0] ? ': ' : '; '}pid ${h.pid}, ${h.label}`).join('')}; ${ahead} waiting ahead of you).`,
        );
      said = ahead;
      await sleep();
    }
  } finally {
    stop();
    rmSync(mine, { force: true });
  }
}

/** Runs argv holding a slot, passing on the signals that would end it, and exits with its code. */
async function main(/** @type {string[]} */ args) {
  const at = args.indexOf('--');
  const [label, argv] = [args[0], args.slice(at + 1)];
  if (at !== 1 || !argv.length) {
    process.stderr.write('Usage: node tools/heavy-lock.mjs <label> -- <command> [args…]\n');
    process.exit(2);
  }
  const release = process.env.POSTBOX_HEAVY_HELD ? () => {} : await acquire({ label });
  const child = spawn(argv[0], argv.slice(1), { stdio: 'inherit', env: { ...process.env, POSTBOX_HEAVY_HELD: '1' } });
  for (const s of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) process.on(s, () => child.kill(s));
  child.on('exit', (code, signal) => {
    release();
    process.exit(code ?? (signal ? 1 : 0));
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main(process.argv.slice(2));
