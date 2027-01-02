// Failing closed and Retry (designs/508/storage-design.md, “When a write fails (ST-3)”; designs/architecture/store.md,
// “When a write fails”): fail() closes the store to commits with the cause, and tells the status listeners. Retry is
// reload(), in the design’s four steps, numbered as it numbers them: quiesce the old writer, recover a private
// candidate, sync its segment on a fresh descriptor, then install, reconcile and reopen writes. Nothing recovered is
// visible, and nothing reconciled runs, before the disk has been proven. A failed snapshot closes nothing.

import { releaseLive } from './store-live.mjs';
import { install, recover } from './store-recover.mjs';
import { syncDir } from './store-snapshot.mjs';
import { dropSynced } from './store-synced.mjs';

const SNAPSHOT_BACKOFF_MS = 30_000; // after a failed snapshot, the first wait before another attempt
const SNAPSHOT_BACKOFF_MAX_MS = 10 * 60_000; // the wait doubles up to this

/**
 * Closes the store to commits on a write that failed (Q9): every queued commit, flush and snapshot is rejected with the
 * cause, held emits are released onto memory (applied and broadcast, not written) and those heard only once synced
 * are dropped, the loop ends, and the status listeners hear. Nothing is written again until reload() reopens.
 * @param {import('./store.mjs').Store} store @param {Error & { code?: string }} e
 */
export function fail(store, e) {
  // By its code: every write refused with the cause says it, agents’ tools included, and Node’s own message names the
  // log’s place on this computer (#732). The server’s log keeps that message.
  const cause = Object.assign(
    new Error(`Postbox can’t write its event log (${e.code ?? 'error'}). Reads go on; changes aren’t saved until Retry or a restart.`),
    { code: e.code },
  );
  console.error(`Postbox can’t write its event log (${e.code ?? 'error'}): ${e.message}. Reads go on; changes aren’t saved until Retry or a restart.`);
  store.writable = false;
  store.cause = cause;
  const queue = store.queue;
  store.queue = [];
  for (const job of queue) {
    if (job.live)
      releaseLive(store, job); // heard in its turn, as it would have been
    else if (job.synced)
      dropSynced(store); // shown only once on the disk: never, now
    else if (job.held)
      store.release(job); // applied and broadcast on the memory the page reads, not written, like every emit from now on
    else if (job.commit) store.waitingCommits--;
    (job.commit ?? job.flush ?? job.snapshot ?? job.synced)?.reject(cause);
  }
  store.tellStatus();
}

/**
 * Retry, one at a time: a second call while one runs joins it. The status listeners hear the result only once the
 * whole order has run, reconciliation included, so nothing that waited starts early.
 * @param {import('./store.mjs').Store} store
 */
export function reload(store) {
  if (store.retrying) return store.retrying;
  // Nothing to retry while writes are open: a reload then would install the disk’s view over memory that is ahead of
  // it, and lose the events in flight (critic’s finding on 1b). A stale tab’s Retry, or a second click, is a no-op.
  // Closing or closed: another store may hold the folder soon. Said as such, whatever cause closed writes before.
  if (store.retiring)
    return Promise.reject(
      Object.assign(new Error('The store is closed: Postbox shut it down, so nothing more is saved here.'), { code: 'ECLOSED', cause: store.cause }),
    );
  if (store.writable || !store.dir) return Promise.resolve();
  store.retrying = retry(store).finally(() => {
    store.retrying = null;
    store.tellStatus();
  });
  store.tellStatus();
  return store.retrying;
}

/** Retry’s four steps, in #508’s storage design’s order (“When a write fails (ST-3)”). @param {import('./store.mjs').Store} store */
async function retry(store) {
  await quiesced(store);
  if (store.retiring) throw gone(store); // close() may begin between any two awaits here: each step checks before it acts
  store.generation++; // 1.
  const old = store.fh;
  store.fh = null;
  await old?.close().catch(() => {});
  if (store.retiring) throw gone(store);
  let c;
  try {
    c = await recover(store); // 2.
  } catch (e) {
    throw closedBy(store, e);
  }
  if (store.retiring) throw gone(store);
  const fh = await store.io.open(store.at(c.segment), 'a').catch((e) => {
    throw closedBy(store, e);
  });
  try {
    await fh.sync(); // 3.
    await syncDir(store);
  } catch (e) {
    await fh.close().catch(() => {});
    throw closedBy(store, e);
  }
  if (store.retiring) {
    await fh.close().catch(() => {}); // close() began meanwhile: nothing installs or reopens
    throw gone(store);
  }
  install(store, c); // 4.
  store.fh = fh;
  await reconciled(store);
  if (store.retiring) throw gone(store);
  store.writable = true;
  store.cause = null;
  store.warned = false;
  store.pump();
}

/**
 * Step 1’s wait: a write still in flight on the old descriptor, and a reconciliation an earlier Retry gave up waiting
 * for (its listener may yet commit, and two reconciliations must not overlap: gpt’s condition on the sweep), each get
 * the bound; past it Retry refuses, and a restart ends them one way or the other.
 * @param {import('./store.mjs').Store} store
 */
async function quiesced(store) {
  if (store.running && !(await settledWithin(store.running, store.retryBoundMs)))
    throw closedBy(store, ownReason('a write is still in flight and the disk isn’t answering; restart Postbox', store.cause?.code));
  if (!store.lateReconcile) return;
  if (!(await settledWithin(store.lateReconcile, store.retryBoundMs)))
    throw closedBy(store, ownReason('an earlier reconciliation is still running; restart Postbox if it never ends', 'EBUSY'));
  store.lateReconcile = null;
}

/**
 * Runs the reload listeners while writes stay closed, within retryBoundMs; one still running stays in lateReconcile
 * (designs/architecture/store.md, “When a write fails”).
 * @param {import('./store.mjs').Store} store
 */
async function reconciled(store) {
  store.reconciling = true;
  // Each listener gets a reconcile bound to this phase; one it keeps and calls after a later Retry is refused.
  const phase = ++store.reconcilePhase;
  const reconcile = (events, options) => store.reconcile(events, { ...options, phase });
  const runs = [...store.reloaders].map((fn) => Promise.resolve().then(() => fn(reconcile)));
  // Every listener’s lifetime, independent of the fail-fast result: one that rejects at once must not hide a sibling
  // still running (gpt’s finding), so on any exit before all have settled the rest stay tracked.
  let allSettled = false;
  const lifetimes = Promise.allSettled(runs).then(() => {
    allSettled = true;
  });
  try {
    const all = Promise.all(runs);
    if (!(await settledWithin(all, store.retryBoundMs))) throw ownReason(`a reload listener didn’t finish within ${store.retryBoundMs} ms`, 'ETIMEDOUT');
    await all;
  } catch (e) {
    if (!allSettled) store.lateReconcile = lifetimes;
    console.error(`A reload listener failed: ${e.message}`);
    throw closedBy(store, ownReason(`reconciliation after the reload failed${e.own ? `: ${e.message}` : ''}`, e.code));
  } finally {
    store.reconciling = false;
  }
}

/** Whether a promise settles within `ms`; the timer is cleared either way, so it never holds the process open. */
export function settledWithin(promise, ms) {
  let timer;
  return Promise.race([
    promise.then(
      () => true,
      () => true,
    ),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Retry found the store closed between two of its steps: it ends here, having changed nothing public. */
const gone = (store) => closedBy(store, ownReason('the store was closed while Retry ran', 'ECLOSED'));

/**
 * A reason Retry gives in its own words, which its cause quotes (closedBy). @param {string} message @param {string | undefined} code
 */
const ownReason = (message, code) => Object.assign(new Error(message), { code, own: true });

/** Records why Retry failed as the store’s cause (the status line shows the latest reason) and gives the error to throw. */
function closedBy(store, e) {
  // Any other error by its code, as fail() says it: Node’s own message, or a read’s that quotes it, names the log’s
  // place on this computer (#732).
  const why = e.own ? `: ${e.message}` : '';
  const cause = Object.assign(new Error(`Retry couldn’t reopen the event log (${e.code ?? 'error'})${why}`), { code: e.code });
  console.error(`Retry couldn’t reopen the event log (${e.code ?? 'error'}): ${e.message}`);
  store.cause = cause;
  return cause;
}

/** A failed snapshot: a warning, and a next-attempt time that doubles up to a cap. @param {import('./store.mjs').Store} store */
export function snapshotFailed(store, e) {
  store.snapshotBackoff = Math.min(store.snapshotBackoff ? store.snapshotBackoff * 2 : SNAPSHOT_BACKOFF_MS, SNAPSHOT_BACKOFF_MAX_MS);
  store.nextSnapshotAt = Date.now() + store.snapshotBackoff;
  store.warning = `A snapshot couldn’t be written (${e.code ?? 'error'}): ${e.message}. Changes are still saved to the log; Postbox tries again in ${Math.round(store.snapshotBackoff / 1000)} s.`;
  console.error(store.warning);
  store.tellStatus();
}

/** A snapshot that succeeded clears the warning and the backoff. @param {import('./store.mjs').Store} store */
export function snapshotSucceeded(store) {
  if (!store.warning) return;
  store.snapshotBackoff = 0;
  store.nextSnapshotAt = 0;
  store.warning = null;
  store.tellStatus();
}
