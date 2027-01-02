// How much disk Postbox uses, and how much its disk has free, for the line in Settings › Backends (#2230;
// designs/architecture/disk.md, “How much Postbox uses”). Measured when a page asks, in a worker, with a time limit,
// and kept a minute, so opening Settings again walks nothing and no page load walks anything.

import { statfs as fsStatfs } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { httpError } from './helpers.mjs';

/** How long one measure answers for. */
export const DISK_USE_FRESH_MS = 60_000;
/** How long the walk may take before what it counted so far is the answer, said as “over”. */
const MEASURE_MS = 10_000;
/** How much longer the worker may take to answer before it’s stopped, as when a disk hangs on one read. */
export const GRACE_MS = 5_000;
/** The worker’s script: it answers folderSize of the folder once, and ends. */
const WORKER = new URL('./folder-size-worker.mjs', import.meta.url);

/** @typedef {import('./folder-size.mjs').FolderSize} FolderSize */
/** @typedef {(dir: string, ms: number) => Promise<FolderSize>} Measure */

/** By data folder, its newest measure: when it started, and its answer. @type {Map<string, { at: number, size: Promise<FolderSize> }>} */
const measures = new Map();
/** By data folder, the worker measuring it now, so the Postbox that closes stops its own. @type {Map<string, Worker>} */
const running = new Map();
/** The workers stopDiskUse stopped: their exit is Postbox closing, answered as a 503, not a failure. @type {WeakSet<Worker>} */
const stopping = new WeakSet();
/** The answer to a measure stopDiskUse cut off: a 503, for what Postbox can’t do now but can later, which the route doesn’t log. */
const closing = () => httpError(503, 'Postbox is closing, so it stopped measuring the data folder. Open Settings again once it’s back.');

/**
 * Measures a folder in a worker, stopped GRACE_MS past its own limit. `script` is a test’s worker in place of WORKER.
 * @param {string} dir @param {number} ms @param {{ script?: URL }} [opts]
 * @returns {Promise<FolderSize>}
 */
export const inWorker = (dir, ms, { script = WORKER } = {}) =>
  new Promise((resolve, reject) => {
    const w = new Worker(script, { workerData: { root: dir, ms } });
    running.set(dir, w);
    const timer = setTimeout(() => {
      reject(new Error(`Measuring the data folder took over ${Math.round((ms + GRACE_MS) / 1000)} seconds, so it was stopped.`));
      void w.terminate();
    }, ms + GRACE_MS);
    timer.unref();
    w.once('message', (size) => {
      clearTimeout(timer);
      resolve(size);
    });
    w.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    w.once('exit', (code) => {
      clearTimeout(timer);
      if (running.get(dir) === w) running.delete(dir);
      // A no-op once it answered. An exit nobody asked for, while Postbox runs, is still a failure the route logs.
      reject(stopping.has(w) ? closing() : new Error(`The worker measuring the data folder stopped (exit code ${code}).`));
    });
  });

/**
 * Stops the worker measuring this data folder, if one is, as its Postbox closes: a walk may have 15 seconds left. Its
 * ask is answered 503, which the route doesn’t log: the stop is Postbox closing, not a failure.
 * @param {string} dataDir
 */
export async function stopDiskUse(dataDir) {
  const w = running.get(dataDir);
  running.delete(dataDir);
  if (!w) return;
  stopping.add(w);
  await w.terminate();
}

/**
 * What the data folder takes on the disk (used), whether the walk stopped at its limit (partial), and what the disk
 * holding it has free (free), in bytes. Two asks within a minute share one measure; a failed one isn’t kept.
 * @param {string} dataDir
 * @param {{ statfs?: import('./disk-room.mjs').Statfs, measure?: Measure, now?: () => number }} [opts]
 * @returns {Promise<{ used: number, free: number, partial: boolean }>}
 */
export async function diskUse(dataDir, { statfs = fsStatfs, measure = inWorker, now = Date.now } = {}) {
  let held = measures.get(dataDir);
  if (!held || now() - held.at > DISK_USE_FRESH_MS) {
    const size = measure(dataDir, MEASURE_MS);
    const mine = { at: now(), size };
    held = mine;
    measures.set(dataDir, mine);
    size.catch(() => {
      if (measures.get(dataDir) === mine) measures.delete(dataDir);
    });
  }
  const [size, { bsize, bavail }] = await Promise.all([held.size, statfs(dataDir)]);
  return { used: size.bytes, free: bsize * bavail, partial: size.partial };
}
