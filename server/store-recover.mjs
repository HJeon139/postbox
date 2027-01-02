// Loading the store from its folder (server/store.mjs; #508’s storage design, “Recovery on load”). There is ONE
// recovery path: recover() reads the snapshot and replays the segments (server/store-replay.mjs) into a PRIVATE
// candidate, a fresh state with the opIds of the commits in the log, touching nothing the store publishes, and load()
// installs it. A commit whose line landed despite a failed fsync is in the candidate at the next start, so its caller’s
// retry with the same opId gets `duplicate`. Retry (server/store-retry.mjs) reuses recover() and install().

import { join } from 'node:path';
import { STORE_WAITS } from '../shared/limits.mjs';
import { emptyState, ownState } from '../shared/state.mjs';
import { checkFormat, recordFormat } from './store-format.mjs';
import { HeldLog } from './store-held.mjs';
import { lockStore, unlockStore } from './store-lock.mjs';
import { replay } from './store-replay.mjs';
import { settledWithin } from './store-retry.mjs';
import { syncDir, writeSnapshot } from './store-snapshot.mjs';
import { readSnapshotFile } from './store-snapshot-lines.mjs';

/**
 * @typedef {{
 *   io: typeof import('node:fs/promises'), dir: string, at: (name: string) => string, segments: () => Promise<{ name: string }[]>,
 *   state: any, ops: Map<string, number>, sinceSnapshot: number, lost: { from: number, to: number, count: number } | null,
 *   rejected: { count: number, first: { seq: number, type: string, error: string }[] } | null,
 *   opsRejected: Map<string, { seq: number, type: string, error: string }>,
 *   segment: string, freshSegment: boolean, retiring: boolean,
 * }} Candidate  what the folder holds, read without touching the store
 */

/**
 * Reads the folder into a private candidate: the snapshot, then every segment after it. Rejects, changing nothing on
 * disk but a torn tail, when a line is damaged (server/store-replay.mjs).
 * @param {import('./store.mjs').Store} store @returns {Promise<Candidate>}
 */
export async function recover(store) {
  const dir = /** @type {string} */ (store.dir);
  /** @type {Candidate} */
  const c = {
    io: store.io,
    dir,
    at: (name) => join(dir, name),
    segments: () => store.segments(),
    state: emptyState(),
    ops: new Map(),
    sinceSnapshot: 0,
    lost: null,
    rejected: null,
    opsRejected: new Map(),
    segment: '',
    freshSegment: false,
    get retiring() {
      return store.retiring; // the candidate stops touching the disk the moment the store begins to close
    },
  };
  await readSnapshot(c);
  await replay(c);
  const segs = await c.segments();
  c.segment = segs.at(-1)?.name ?? `events-${c.state.seq + 1}.jsonl`;
  c.freshSegment = !segs.length; // the writer syncs the folder once the first commit lands in a file it made
  return c;
}

/** Reads the snapshot, or once, Stage 2’s store.json as the first snapshot. @param {Candidate} c */
async function readSnapshot(c) {
  const snapPath = c.at('snapshot.json');
  try {
    c.state = ownState({ ...emptyState(), ...(await readSnapshotFile(c.io, snapPath)) }); // line by line (#1180)
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`Couldn’t read the snapshot at ${snapPath}: ${e.message}`);
    const legacy = c.at('store.json');
    try {
      c.state = ownState({ ...emptyState(), ...JSON.parse(await c.io.readFile(legacy, 'utf8')) });
      await writeSnapshot(c);
      if (c.retiring) return;
      await c.io.rename(legacy, `${legacy}.migrated`);
      await syncDir(c); // both renames durable before the old file is taken as read
    } catch (le) {
      if (le.code !== 'ENOENT') throw new Error(`Couldn’t read the old store at ${legacy}: ${le.message}`);
    }
  }
}

/**
 * Makes the candidate the store’s published view, on a new epoch, with the writer at the end of its last segment and
 * nothing numbered ahead of the state. The since() backlog starts over: a page on the old epoch resyncs anyway.
 * @param {import('./store.mjs').Store} store @param {Candidate} c
 */
export function install(store, c) {
  // The state object keeps its identity: the runtime and the ledger hold it. Its collections are the candidate’s, so a
  // sub-object held across the install is stale (designs/architecture/store.md, “The 1b invariants”, I3a).
  for (const key of Object.keys(store.state)) delete store.state[key];
  Object.assign(store.state, c.state);
  store.ops = c.ops;
  store.opsRejected = c.opsRejected; // a retry of a commit the load held as rejected is rejected again
  store.sinceSnapshot = c.sinceSnapshot;
  store.lost = c.lost;
  store.rejected = c.rejected;
  if (c.rejected)
    console.warn(
      `The event log holds ${c.rejected.count} event${c.rejected.count === 1 ? '' : 's'} Postbox couldn’t apply, kept as rejected (first at ${c.rejected.first[0].seq}).`,
    );
  store.segment = c.segment;
  store.freshSegment = c.freshSegment;
  store.ahead = 0;
  store.held = 0;
  /** @type {any} */ (store).heldLive = 0; // a live frame of the old history goes with the queue: the pages load the state again
  store.heldLog = new HeldLog(); // with held and the queue, so no pending read sees a job of the old history
  store.views.clear();
  store.waitingCommits = 0;
  store.queue = [];
  store.events = [];
  store.writtenThrough = store.state.seq;
  store.savedThrough = store.state.seq;
  store.epoch = store.newEpoch();
}

/**
 * Takes the folder (one store per folder, or it rejects naming the holder), reads it, and leaves the writer at its end.
 * @param {import('./store.mjs').Store} store @param {{ fresh?: boolean }} [options]
 */
export async function load(store, { fresh = false } = {}) {
  if (!store.dir) {
    store.epoch = store.newEpoch();
    return store;
  }
  // A folder a newer Postbox wrote is refused before anything in it changes, the lock included (#683). A fresh start
  // empties it anyway.
  if (!fresh) await checkFormat(store.io, (n) => store.at(n));
  await store.io.mkdir(store.dir, { recursive: true });
  store.lock = await lockStore(store.io, store.dir);
  try {
    // Again under the lock: a newer Postbox could have opened the folder and gone between the first read and the lock.
    // The first read has warned about a record it couldn’t read.
    if (!fresh)
      await checkFormat(
        store.io,
        (n) => store.at(n),
        () => {},
      );
    // A fresh start empties the folder only once it holds the lock, so a running Postbox’s files are never deleted
    // under it (the integrator’s review of 1a).
    // The asset folder and the reviews’ texts go too: their files belong to the state this empties, and left there, the asset pass at load
    // (server/asset-orphans.mjs) found them unnamed, warned, and kept them for good.
    if (fresh)
      for (const n of await store.io.readdir(store.dir))
        if (/^(store\.json|snapshot\.json|events-\d+\.jsonl)/.test(n) || n === 'assets' || n === 'reviews')
          await store.io.rm(store.at(n), { force: true, recursive: true });
    // A snapshot’s temporary file left by a process that stopped while writing it (#1314): up to about 190 MB at
    // 1,000,000 items, and nothing else removes it. The format record’s, likewise (#683). With the lock held, no other
    // store is writing one here.
    for (const n of await store.io.readdir(store.dir)) if (/^(snapshot|format)\.json\.\d+\.tmp$/.test(n)) await store.io.rm(store.at(n), { force: true });
    install(store, await recover(store));
    await recordFormat(store.io, (n) => store.at(n));
    // The folder’s entries are made durable once per start: a segment rotated by an earlier run that only ever held
    // emits may never have had its entry synced (the integrator’s review of 1a). A filesystem that can’t sync a
    // folder is tolerated; any other error refuses the start.
    await syncDir(store); // its own tolerance for a filesystem that can’t sync a folder (one set, everywhere)
  } catch (e) {
    await unlockStore(store.io, store.lock);
    store.lock = null;
    throw e;
  }
  return store;
}

/**
 * Waits for what is under way: a Retry, a writer pass, a reconciliation an earlier Retry detached. Re-read after each
 * wait, since a Retry that times out meanwhile hands its still-running listener to lateReconcile after the first
 * reading (gpt’s finding on 1b); ends when a reading shows nothing new. Whether all of it settled before the bound
 * passed with no progress.
 * @param {import('./store.mjs').Store} store
 */
async function drained(store) {
  let seen = new Set();
  for (;;) {
    const now = [store.retrying, store.running, store.lateReconcile].filter(Boolean);
    const fresh = now.filter((p) => !seen.has(p));
    if (!fresh.length) return true;
    seen = new Set([...seen, ...fresh]);
    if (!(await settledWhileProgressing(store, Promise.all(fresh.map((p) => p.catch(() => {})))))) return false;
  }
}

/**
 * Whether a promise settles before the writer goes the bound without finishing a step. A slow disk that keeps answering
 * is waited for, however long its writes take in all; one that stops answering is given up on within the bound
 * (#1314: a 100,000-item store’s writer pass ran past 3 s in all while it worked).
 * @param {import('./store.mjs').Store} store @param {Promise<unknown>} promise
 */
async function settledWhileProgressing(store, promise) {
  const began = Date.now();
  for (;;) {
    // The bound runs from the later of the wait’s start and the last step: a step that lands early in a wait doesn’t
    // buy a whole new window, so a hang right after it fails within the bound (the integrator’s review of #1324).
    const idleBy = Math.max(began, store.steppedAt) + store.retryBoundMs;
    // A step the disk is still working on is progress too, up to a limit of its own from when it began: one write
    // took a CI runner 3.6 s with this check on time, and nothing was wrong but the disk’s speed (#1314).
    const stepBy = stepInFlight(store) ? store.step.since + stepBound(store) : 0;
    const left = Math.max(idleBy, stepBy) - Date.now();
    if (left <= 0) return false;
    // No one wait is longer than the bound: a step that finishes early leaves the short rule to hold from then, and
    // only the next reading sees that it has finished (the integrator’s review of #1421).
    const wait = Math.min(left, store.retryBoundMs);
    const due = Date.now() + wait;
    if (await settledWithin(promise, wait)) return true;
    // How late this check's own timer ran: seconds late means this process was starved of CPU, not the disk (#1314).
    // The latest of this close()’s checks: a step that begins only once the process is let run again gets a wait of
    // its own, on time, which mustn’t hide that the check before it ran late.
    lateBy.set(store, Math.max(lateBy.get(store) ?? 0, Date.now() - due));
  }
}

/** Whether the writer has begun a disk step that hasn’t finished. @param {import('./store.mjs').Store} store @returns {store is import('./store.mjs').Store & { step: { what: string, since: number, done: boolean } }} */
const stepInFlight = (store) => Boolean(store.step && !store.step.done);

/** Which limit close() gave up at: a step’s own, when one was still in flight, else the bound on no progress. @param {import('./store.mjs').Store} store */
const gaveUpOn = (store) =>
  stepInFlight(store) ? `a disk step hasn’t finished in ${stepBound(store)} ms` : `a write or Retry has made no progress for ${store.retryBoundMs} ms`;

/**
 * How long close() gives one disk step that is still running. A store with its own bound gives the longer limit; one
 * whose bound a caller shortened, as tests do, gives that bound for a step too, unless the caller names a limit for
 * a step (`stepBoundMs`).
 * @param {import('./store.mjs').Store & { stepBoundMs?: number }} store
 */
export const stepBound = (store) => store.stepBoundMs ?? (store.retryBoundMs === STORE_WAITS.noProgressMs ? STORE_WAITS.stepMs : store.retryBoundMs);

/** How late each store’s last close() check ran against its timer, for close()’s error (#1314). */
const lateBy = new WeakMap();

/** Seconds, to a tenth. @param {number} ms */
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

/**
 * What close() was waiting on when it gave up, so one failure tells a slow disk from a starved process (#1314): the
 * step the writer began last and how long it had run, or how long since it finished, and how late close()'s own check
 * ran. A step running long with a check on time is the disk; a check seconds late is this process starved of CPU.
 * @param {import('./store.mjs').Store} store
 */
function stalled(store) {
  const late = `this check ran ${secs(lateBy.get(store) ?? 0)} late`;
  const step = store.step;
  if (!step) return `no disk step had begun; ${late}`;
  if (step.done) return `${step.what} had finished ${secs(Date.now() - store.steppedAt)} before, with no step since; ${late}`;
  return `${step.what} had run ${secs(Date.now() - step.since)}; ${late}`;
}

const CLOSED = () => Object.assign(new Error('The store is closed: Postbox shut it down, so nothing more is saved here.'), { code: 'ECLOSED' });

/**
 * Flushes, releases the folder and closes this store for good: a late emit or commit (an adapter’s exit callback after
 * shutdown) is refused and never reopens the segment, since another store may hold the folder by then. Rejects, with
 * the lock KEPT, when a Retry or a write under way hasn’t settled within the bound.
 * @param {import('./store.mjs').Store} store
 */
export async function close(store) {
  // The boundary, before any await: from here no Retry starts, no commit or emit is taken, and no destructive step
  // (a torn-tail trim, a snapshot’s rename or pruning) runs on this store’s behalf (gpt’s finding: a Retry started in
  // close()’s first await trimmed the next owner’s line).
  store.closing = true;
  store.cause ??= CLOSED();
  lateBy.delete(store);
  // A Retry or a writer pass under way finishes first, then the queue is flushed (flush() is the one path still open on
  // a closing store), each within a bound. The bound decides only what the caller is told: a flag can’t cancel a write
  // or a rename already handed to the disk, so past it the lock is KEPT and close() rejects (I3c in
  // designs/architecture/store.md, “The 1b invariants”). The process’s exit releases the lock, and the next start
  // takes over the stale record.
  let quiet = await drained(store);
  // The final flush runs whenever writes are open, queue or no queue: an emit is appended without a sync, so a drained
  // queue still leaves an acknowledged line unsynced (gpt’s finding), and the flush is the sync. Its failure is the
  // caller’s to hear, not swallowed.
  /** @type {(Error & { code?: string, cause?: Error }) | null} */
  let failed = null;
  if (quiet && store.writable) {
    const flushed = store.flush().then(
      () => null,
      (e) => e,
    );
    quiet = await settledWhileProgressing(store, flushed);
    if (quiet) failed = await flushed;
  }
  store.closed = true;
  store.writable = false;
  if (!quiet || failed) {
    const why = failed
      ? `its last sync failed (${failed.code ?? 'error'}), so the log may not be durable` // by its code, as fail() says it (#732)
      : `${gaveUpOn(store)} (${stalled(store)})`;
    store.cause = Object.assign(
      new Error(`The store can’t close: ${why}. Stop the process; its lock on the folder goes with it, and the next start takes the folder over.`),
      {
        code: failed?.code ?? 'EBUSY',
      },
    );
    console.error(`${store.cause.message}${failed ? ` ${(failed.cause ?? failed).message}` : ''}`);
    throw store.cause;
  }
  store.cause = CLOSED();
  try {
    await store.fh?.close();
  } catch (e) {
    console.error(`The event log’s descriptor didn’t close cleanly: ${e.message}`); // the lock is released either way (1a’s fix)
  } finally {
    store.fh = null;
    await unlockStore(store.io, store.lock);
    store.lock = null;
  }
}
