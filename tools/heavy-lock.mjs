// One heavy suite at a time on this machine: Playwright, the integration or the process tests (designs/developing.md,
// “Running the gate”; designs/engineering-practices.md, “How `npm run check` runs”). A slot is a file naming the pid
// that holds it, so a run that’s killed holds nothing.
//
//   node tools/heavy-lock.mjs <label> -- <command> [args…]   runs the command holding a slot, and exits with its code

import { spawn } from 'node:child_process';
import { linkSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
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

/** A slot’s holder, or null where it’s free: no file, one damaged, or one whose pid has exited. */
function holder(/** @type {string} */ path, /** @type {(pid: number) => boolean} */ alive) {
  try {
    const h = JSON.parse(readFileSync(path, 'utf8'));
    return Number.isInteger(h?.pid) && alive(h.pid) ? h : null;
  } catch {
    return null;
  }
}

/**
 * How many live runs have waited longer than this one: each waiter’s own file, `.<pid>.json`, holds its `since`, and
 * a run that was killed counts for nothing. Runs that began together go by pid.
 */
function waitingAhead(/** @type {string} */ dir, /** @type {number} */ pid, /** @type {string} */ since, /** @type {(pid: number) => boolean} */ alive) {
  let ahead = 0;
  for (const name of readdirSync(dir)) {
    if (!/^\.\d+\.json$/.test(name)) continue;
    const w = holder(join(dir, name), alive);
    if (w && w.pid !== pid && typeof w.since === 'string' && (w.since < since || (w.since === since && w.pid < pid))) ahead++;
  }
  return ahead;
}

/**
 * Takes a slot, waiting `every` ms at a time until one is free, and returns the function that lets it go. The slot’s
 * file is written whole beside it, then linked into place, which fails if another run got there first.
 * @param {{ label: string, dir?: string, slots?: number, pid?: number, alive?: (pid: number) => boolean,
 *   log?: (m: string) => void, sleep?: () => Promise<void>, every?: number, now?: () => Date }} o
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
  now = () => new Date(),
  sleep = () => new Promise((ok) => setTimeout(ok, every)),
}) {
  mkdirSync(dir, { recursive: true });
  const mine = join(dir, `.${pid}.json`);
  const since = now().toISOString();
  writeFileSync(mine, JSON.stringify({ pid, label, since }));
  let said = -1; // the number ahead when it last said so
  try {
    for (;;) {
      /** @type {{ pid: number, label: string }[]} */
      const held = [];
      /** @type {string[]} */
      const free = [];
      for (let i = 0; i < slots; i++) {
        const path = join(dir, `slot-${i}.json`);
        const h = holder(path, alive);
        if (h) held.push(h);
        else free.push(path);
      }
      // Only the longest waiters take the free slots, so a run that came later can’t go ahead of one that waited.
      const ahead = waitingAhead(dir, pid, since, alive);
      for (const path of ahead < free.length ? free : []) {
        // Two runs that both find a slot’s holder gone can both take it, one removing the other’s: then one more suite
        // runs for a while than the slots allow, which is the cost of a lock with no daemon.
        try {
          unlinkSync(path);
        } catch {}
        try {
          linkSync(mine, path);
        } catch {
          continue; // another run took it between the look and the link
        }
        return () => {
          if (holder(path, () => true)?.pid === pid) unlinkSync(path);
        };
      }
      if (said !== ahead)
        log(
          `Waiting for a heavy-suite slot (${held.length} of ${slots} in use${held.map((h) => `${h === held[0] ? ': ' : '; '}pid ${h.pid}, ${h.label}`).join('')}; ${ahead} waiting ahead of you).`,
        );
      said = ahead;
      await sleep();
    }
  } finally {
    unlinkSync(mine);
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
