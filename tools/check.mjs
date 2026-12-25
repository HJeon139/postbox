// npm run check: Biome, types, the project lints, contrast, then the unit, integration and process tests, one after
// another, stopping at the first that fails (designs/engineering-practices.md, “How `npm run check` runs”). Each stage
// runs in a process group of its own, so a signal reaches it only through the forwarding here (#815).

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signalGroupId } from '../shared/signal-group.mjs';
import { gateRunDir } from './gate-tmp.mjs';
import { SLOT_DIR } from './heavy-lock.mjs';

export const STAGES = ['lint', 'typecheck', 'lint:project', 'check:contrast', 'test', 'test:integration', 'test:process'];
const TEST_STAGES = new Set(['test', 'test:integration', 'test:process']);
/** The stages that must leave nothing in the run’s folder (#797, #922): test:process drives Chromium, which leaves its own. */
const CLEAN_STAGES = new Set(['test', 'test:integration']);
/** Playwright’s and Node’s own entries in a temp folder, which no test of ours makes. */
export const NOT_LEFTOVERS = /^(playwright[-_]|node-compile-cache$|mcs-telemetry-)/;

/** The exit code of a run a signal ended, as a shell reports it: 128 plus the signal’s number. */
export const SIGNAL_EXIT = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };

const secs = (/** @type {number} */ ms) => `${(ms / 1000).toFixed(1)} s`;

/**
 * @typedef {{ pid?: number }} Child
 * @typedef {{ path: string, close: () => void, list: () => string[] }} RunFolder
 * @typedef {(script: string, env: Record<string, string> | undefined, spawned: (child: Child) => void) => Promise<number>} Run
 */

/**
 * `npm run <script>` in a process group of its own, its output passed through, with env added to this process’s;
 * hands spawned its child, and resolves with its exit code.
 * @type {Run}
 */
function npmRun(script, env, spawned) {
  return new Promise((ok) => {
    const options = { stdio: /** @type {const} */ ('inherit'), env: { ...process.env, ...env }, detached: true };
    const child = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', '-s', script], options);
    spawned(child);
    child.on('error', () => ok(127));
    child.on('exit', (code, signal) => ok(code ?? (signal ? 1 : 0)));
  });
}

/**
 * Runs the stages in order and returns the exit code: 0, the first failing stage’s, or SIGNAL_EXIT’s for the first
 * signal, once the stage ends. With a runDir, the test stages get TMPDIR set to the folder it opens, which is closed
 * however the run ends, and a clean stage that leaves entries there, or around which it can’t be listed, fails with 1.
 * @param {{ stages?: string[], run?: Run, now?: () => number, log?: (m: string) => void,
 *   runDir?: { open: () => RunFolder }, signals?: Pick<NodeJS.EventEmitter, 'on' | 'off'>,
 *   kill?: (pid: number, signal: NodeJS.Signals) => unknown }} [o]
 */
export async function check(o = {}) {
  const { stages = STAGES, run = npmRun, now = Date.now, log = (m) => process.stdout.write(`${m}\n`), runDir, signals = process } = o;
  const { kill = (pid, sig) => process.kill(pid, sig) } = o;
  /** @type {keyof SIGNAL_EXIT | undefined} */
  let stopping;
  /** @type {Child | undefined} */
  let child;
  const stop = (/** @type {keyof SIGNAL_EXIT} */ sig) => {
    const again = stopping !== undefined;
    stopping ??= sig;
    if (child?.pid) signalGroup(kill, child.pid, again ? 'SIGKILL' : sig);
  };
  const handlers = Object.keys(SIGNAL_EXIT).map((sig) => /** @type {const} */ ([sig, () => stop(/** @type {keyof SIGNAL_EXIT} */ (sig))]));
  for (const [sig, h] of handlers) signals.on(sig, h);
  const dir = runDir?.open();
  // The heavy-lock’s slots stay in the shared temp folder, where other runs look for them.
  const testEnv = dir && { TMPDIR: dir.path, POSTBOX_HEAVY_DIR: SLOT_DIR };
  /** @type {string[]} Why a clean stage failed, printed after the summary, so a passing suite’s exit 1 is explained there. */
  const why = [];
  const stage = async (/** @type {string} */ s) => {
    if (stopping) return SIGNAL_EXIT[stopping];
    /** @type {Set<string> | undefined} */
    let before;
    try {
      before = dir && CLEAN_STAGES.has(s) ? new Set(dir.list()) : undefined;
    } catch (e) {
      return unlisted(s, dir, e, why);
    }
    const code = await run(s, TEST_STAGES.has(s) ? testEnv : undefined, (c) => (child = c));
    child = undefined;
    if (stopping) return SIGNAL_EXIT[stopping];
    return code === 0 && dir && before ? leftovers(s, dir, before, why) : code;
  };
  /** @type {{ code: number, last: string[] }} */
  let result;
  try {
    result = await stagesInOrder(stages, stage, now, log);
  } finally {
    closeQuietly(dir, log);
    for (const [sig, h] of handlers) signals.off(sig, h);
  }
  for (const line of [...result.last, ...why]) log(line);
  return result.code;
}

/**
 * Sends signal to a stage’s whole process group: npm, its shell and whatever they started. A group that has already
 * exited has nothing left to signal.
 * @param {(pid: number, signal: NodeJS.Signals) => unknown} kill @param {number} pid @param {NodeJS.Signals} signal
 */
function signalGroup(kill, pid, signal) {
  try {
    signalGroupId(pid, signal, kill);
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ESRCH') throw e;
  }
}

/**
 * 1 when a stage left entries in the run’s folder that weren’t there before it, with a line in why that names them,
 * their random six-character tail cut; else 0.
 * @param {string} stage @param {RunFolder} dir @param {Set<string>} before @param {string[]} why
 */
function leftovers(stage, dir, before, why) {
  /** @type {string[]} */
  let names;
  try {
    names = dir.list();
  } catch (e) {
    return unlisted(stage, dir, e, why);
  }
  const left = names.filter((n) => !before.has(n) && !NOT_LEFTOVERS.test(n));
  if (left.length === 0) return 0;
  const cut = left.map((n) => n.replace(/[A-Za-z0-9]{6}$/, '…')).join(', ');
  why.push(`✖ ${stage} left ${left.length} ${left.length === 1 ? 'entry' : 'entries'} in its temp folder ${dir.path}: ${cut}`);
  return 1;
}

/**
 * 1, with a line in why, for a run folder that couldn’t be listed around a clean stage: a test may have removed it,
 * and what the stage left can’t be checked.
 * @param {string} stage @param {RunFolder | undefined} dir @param {unknown} e @param {string[]} why
 */
function unlisted(stage, dir, e, why) {
  why.push(`✖ ${stage}: npm run check couldn’t list its temp folder ${dir?.path}: ${/** @type {Error} */ (e).message}`);
  return 1;
}

/**
 * Removes the run’s folder. A folder that can’t be removed is a warning, not a failed check: the next run’s sweep
 * takes it once it’s over an hour old.
 * @param {{ path: string, close: () => void } | undefined} dir @param {(m: string) => void} log
 */
function closeQuietly(dir, log) {
  try {
    dir?.close();
  } catch (e) {
    log(`⚠ npm run check couldn’t remove its temp folder ${dir?.path}: ${/** @type {Error} */ (e).message}`);
  }
}

/**
 * Runs the stages, logging each one’s line as it ends, and returns the exit code with the run’s last lines, which
 * check prints once it has removed the run’s folder.
 * @param {string[]} stages @param {(stage: string) => Promise<number>} run @param {() => number} now
 * @param {(m: string) => void} log
 * @returns {Promise<{ code: number, last: string[] }>}
 */
async function stagesInOrder(stages, run, now, log) {
  const start = now();
  /** @type {string[]} */
  const times = [];
  for (const stage of stages) {
    const t0 = now();
    const code = await run(stage);
    const took = now() - t0;
    times.push(`${stage} ${secs(took)}`);
    if (code !== 0) {
      const failed = `npm run check failed at ${stage} after ${secs(now() - start)}: ${times.join(', ')}.`;
      return { code, last: [`✖ ${stage} failed (exit ${code}) in ${secs(took)}`, failed] };
    }
    log(`✔ ${stage} in ${secs(took)}`);
  }
  return { code: 0, last: [`npm run check passed in ${secs(now() - start)}: ${times.join(', ')}.`] };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exit(await check({ runDir: gateRunDir() }));
