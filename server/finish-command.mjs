// `postbox --finish` (#2898; designs/architecture/live-update.md): asks the Postbox running on a data folder to let the
// turns under way end, start no others, and stop. It asks with SIGUSR2, whose default ends a process on the spot, so it
// signals only a process that said it takes one: a running Postbox keeps `postbox.finish` beside its lock, naming its
// process and when that process started, so neither an older build nor a stranger with a reused process ID gets it.

import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { LOCK } from './home.mjs';
import { readPid, sweepDrafts } from './lock-file.mjs';
import { alive, started } from './store-lock.mjs';

const TAKES = 'postbox.finish';
const LOOK_MS = 250;

/** What a file says, or null when there’s none. One that can’t be read says nothing: ''. @param {string} path */
function textOf(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    return /** @type {any} */ (e).code === 'ENOENT' ? null : '';
  }
}

/** Writes the file whole, in place of whatever has its name, a link included. @param {string} path @param {string} text */
function replaceWith(path, text) {
  const draft = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.new`;
  try {
    writeFileSync(draft, text, { flag: 'wx', mode: 0o600 });
    renameSync(draft, path);
  } finally {
    rmSync(draft, { force: true });
  }
}

/**
 * This Postbox takes the signal from now on: `finish` runs once, at the first. The file goes as the process exits.
 * @param {string} dataDir @param {() => unknown} finish
 */
export async function takesFinish(dataDir, finish) {
  let asked = false;
  process.on('SIGUSR2', () => {
    if (asked) return;
    asked = true;
    finish();
  });
  const path = join(dataDir, TAKES);
  const own = JSON.stringify({ pid: process.pid, started: await started(fs, process.pid) });
  try {
    replaceWith(path, own);
  } catch (e) {
    return console.warn(`Postbox runs as usual, but \`postbox --finish\` can’t reach it: ${e instanceof Error ? e.message : e}`);
  }
  sweepDrafts(dataDir, TAKES); // one a start that died left
  // Only its own: one the next Postbox wrote meanwhile stays.
  process.on('exit', () => {
    if (textOf(path) === own) rmSync(path, { force: true });
  });
}

/** When the process that said it takes the signal started, if that was this one. @param {string} dataDir @param {number} pid @returns {number | null} */
function saidStart(dataDir, pid) {
  try {
    const said = JSON.parse(textOf(join(dataDir, TAKES)) ?? '');
    return said.pid === pid && Number.isFinite(said.started) ? said.started : null;
  } catch {
    return null; // no file, or not one of ours
  }
}

/**
 * The process table, which a test stands in for.
 * @typedef {{ alive: (pid: number) => boolean, started: (pid: number) => Promise<number | null>, kill: (pid: number, signal: NodeJS.Signals) => void }} Probe
 */
/** @type {Probe} */
const PROCESSES = {
  alive,
  started: (pid) => started(fs, pid),
  kill(pid, signal) {
    try {
      process.kill(pid, signal);
    } catch (e) {
      if (/** @type {any} */ (e).code !== 'ESRCH') throw e; // it exited by itself since it was looked at
    }
  },
};

/** Whether the lock names the process, or can’t be read to tell. @param {string} dataDir @param {number} pid */
function namedByLock(dataDir, pid) {
  const lock = textOf(join(dataDir, LOCK));
  return lock !== null && (readPid(lock) ?? pid) === pid;
}

/**
 * Waits for the process to exit, and past the limit stops it. Its ID can go to another process once it has exited, and a
 * computer can sleep in between, so each look and the stop go by when it started. `ps` gives that in local time, so a
 * time zone change alters it too: another start means it has exited only once the lock doesn’t name it, and stops nothing.
 * @param {{ dataDir: string, pid: number, start: number, withinMs: number, lookMs: number, probe: Probe, say: (line: string) => void }} o
 */
async function untilGone({ dataDir, pid, start, withinMs, lookMs, probe, say }) {
  const end = performance.now() + withinMs;
  let stopped = false;
  while (probe.alive(pid)) {
    const now = await probe.started(pid);
    if (now !== null && now !== start && !namedByLock(dataDir, pid)) return;
    if (!stopped && now === start && performance.now() >= end) {
      stopped = true;
      say('Work is still under way after that long, so Postbox stops it now. What agents were asked is given again at its next start.');
      probe.kill(pid, 'SIGTERM');
    }
    await new Promise((r) => setTimeout(r, lookMs));
  }
}

/** Ctrl-C ends the command alone, and says so: Postbox has been asked already. @param {(line: string) => void} say */
function saysOnInterrupt(say) {
  const left = () => {
    say(
      'This command has ended, but Postbox still stops once its turns have ended, and starts no others until then. To stop it now, run `postbox --finish --within 0` with the same --data.',
    );
    process.exit(130);
  };
  process.once('SIGINT', left);
  return () => void process.off('SIGINT', left);
}

/**
 * Asks, and waits until that Postbox has exited and let its folder go. Past `withinMs` it’s stopped as Ctrl-C stops it.
 * Returns the exit code: 0 once no Postbox runs there.
 * @param {string} dataDir @param {{ withinMs: number, lookMs?: number, probe?: Probe, say?: (line: string) => void }} o
 */
export async function finishOther(dataDir, { withinMs, lookMs = LOOK_MS, probe = PROCESSES, say = console.log }) {
  const lock = textOf(join(dataDir, LOCK));
  const pid = readPid(lock ?? '');
  if (lock !== null && pid === null) {
    say(`The lock in ${dataDir} (${LOCK}) is unreadable, so this command can’t tell whether a Postbox runs there. Try again in a moment.`);
    return 1;
  }
  if (pid === null || !probe.alive(pid)) {
    say(`No Postbox is running on ${dataDir}.`);
    return 0;
  }
  const start = saidStart(dataDir, pid);
  if (start === null || start !== (await probe.started(pid))) {
    say(
      `The Postbox running on ${dataDir} (process ${pid}) can’t finish its turns first: it’s still starting, or it’s a version from before this command. Try again in a moment, or stop it with Ctrl-C once its agents are idle.`,
    );
    return 1;
  }
  const off = saysOnInterrupt(say);
  probe.kill(pid, 'SIGUSR2');
  say(`Postbox (process ${pid}) is letting the turns under way end, and starts no others. What comes now waits for its next start.`);
  await untilGone({ dataDir, pid, start, withinMs, lookMs, probe, say });
  off();
  say('Postbox has stopped.');
  return 0;
}
