// Emits heard only once their line is synced (#2602; designs/architecture/review-threads.md, “A write”): what shows the
// person their answer to a review is done reaches them only once the event log holds it through a crash. They’re held
// as emits behind a commit are, so store.pending sees them and what’s decided next is decided on them, which a commit in
// flight isn’t. The writer numbers them in their turn, writes and syncs their line, then applies them and tells the
// listeners (writeSynced, server/store-commit.mjs). When that write fails they’re dropped, never applied.

/**
 * Runs fn with each emit it makes held until its line is synced. Gives what fn gives, and when they’re all heard: it
 * rejects, with none of them applied, when their line can’t be synced. When fn throws, what it emitted is dropped.
 * @template T @param {import('./store.mjs').Store} store @param {() => T} fn @returns {[T, Promise<void>]}
 */
export function heardOnceSynced(store, fn) {
  // Nothing held now would be written until a Retry, which drops it unheard: the caller checks writes are open first.
  if (!store.writable) throw store.cause;
  /** @type {any[]} */
  const jobs = [];
  store.syncing = (job) => {
    job.heard = new Promise((resolve, reject) => {
      job.synced = { resolve, reject };
    });
    jobs.push(job);
  };
  try {
    const value = fn();
    return [value, Promise.all(jobs.map((job) => job.heard)).then(() => {})];
  } catch (e) {
    // Refused whole, as a run that throws before it emits: none of it is written or heard. What it emitted is the last
    // held, since nothing else emits while it runs.
    for (const job of jobs.reverse()) {
      store.queue.splice(store.queue.lastIndexOf(job), 1);
      store.heldLog.pop();
      dropped(store);
    }
    throw e;
  } finally {
    store.syncing = null;
  }
}

/**
 * When an emit is heard, if it’s held until its line is synced, or null: it rejects when it’s dropped. Read as it’s made,
 * when it’s the last held. @param {import('./store.mjs').Store} store @param {any} ev  as emit() gave it
 * @returns {Promise<void> | null}
 */
export function heardOf(store, ev) {
  for (let i = store.heldLog.length - 1; i >= 0; i--) if (store.heldLog.at(i).held === ev) return store.heldLog.at(i).heard ?? null;
  return null;
}

/**
 * When each emit that `is` picks and that’s held until its line is synced is heard, one promise each, which rejects when
 * it’s dropped: none when none is held so. @param {import('./store.mjs').Store} store @param {(ev: any) => boolean} is
 * @returns {Promise<void>[]}
 */
export function syncedHeard(store, is) {
  const waits = [];
  for (let i = 0; i < store.heldLog.length; i++) {
    const job = store.heldLog.at(i);
    if (job.synced && is(job.held)) waits.push(job.heard);
  }
  return waits;
}

/**
 * Drops the first held emit, whose line wasn’t synced: it’s never applied or heard. Its caller is told why once the
 * store has the cause. @param {import('./store.mjs').Store} store
 */
export function dropSynced(store) {
  store.heldLog.shift();
  dropped(store);
}

/** What a held emit taken out of heldLog unapplied leaves to count. @param {import('./store.mjs').Store} store */
function dropped(store) {
  store.held--;
  store.views.clear(); // a pending view may have been built with it
}
