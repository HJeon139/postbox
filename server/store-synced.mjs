// Emits heard only once their line is synced (#2602; designs/architecture/review-threads.md, “A write”): what shows the
// person their answer to a review is done reaches them only once the event log holds it through a crash. They’re held
// as emits behind a commit are, so store.pending sees them and what’s decided next is decided on them, which a commit in
// flight isn’t. The writer numbers them in their turn, writes and syncs their line, then applies them and tells the
// listeners (writeSynced, server/store-commit.mjs). When that write fails they’re dropped, never applied.

/**
 * Runs fn with each emit it makes held until its line is synced. Gives what fn gives, and when they’re all heard: it
 * rejects, with none of them applied, when their line can’t be synced.
 * @template T @param {import('./store.mjs').Store} store @param {() => T} fn @returns {[T, Promise<void>]}
 */
export function heardOnceSynced(store, fn) {
  // Nothing held now would be written until a Retry, which drops it unheard: the caller checks writes are open first.
  if (!store.writable) throw store.cause;
  /** @type {Promise<void>[]} */
  const heard = [];
  store.syncing = (job) => {
    heard.push(
      new Promise((resolve, reject) => {
        job.synced = { resolve, reject };
      }),
    );
  };
  try {
    return [fn(), Promise.all(heard).then(() => {})];
  } finally {
    store.syncing = null;
  }
}

/**
 * Drops a held emit whose line wasn’t synced, the first that’s held: it’s never applied or heard. Its caller is told
 * why once the store has the cause. @param {import('./store.mjs').Store} store
 */
export function dropSynced(store) {
  store.heldLog.shift();
  store.held--;
  store.views.clear(); // a pending view may have been built with it
}
