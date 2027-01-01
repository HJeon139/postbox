// The store’s writer (server/store.mjs; designs/508/storage-design.md, “The writer”, “commit” and “When a write fails
// (ST-3)”): one loop that appends every line to the current log segment, in the order the events were numbered, and
// takes the snapshots. A commit’s bytes are written whole, then fsynced, and only then applied, kept for since() and
// broadcast: before the fsync, nothing of it shows anywhere. A loop whose generation is no longer the store’s finishes
// its step and publishes nothing.

import { releaseLive } from './store-live.mjs';
import { opRecord, refuseReserved, rejectedError } from './store-reject.mjs';
import { RunLines, sameRun } from './store-run.mjs';
import { snapshotNow, syncDir } from './store-snapshot.mjs';
import { dropSynced } from './store-synced.mjs';

/** The segment the log is being appended to, opened once. @param {import('./store.mjs').Store} store */
async function handle(store) {
  if (store.closed) throw store.cause; // never reopened after close(): another store may hold the folder now
  store.fh ??= await store.io.open(store.at(store.segment), 'a');
  return store.fh;
}

/** The error a fenced writer fails its step with: the commit may be on disk, and the next load decides. */
const fenced = () =>
  Object.assign(new Error('The store was reset while this write was in flight; its outcome is whatever the next load reads back.'), { code: 'ERELOADED' });

/** The disk step the writer begins: close() names it if it gives up while it runs (#1314). @param {{ step?: any }} store @param {string} what */
export function stepOn(store, what) {
  store.step = { what, since: Date.now(), done: false };
}

/** The disk finished the writer’s step: close() waits while these come (#1314). @param {{ steppedAt?: number, step?: any }} store */
export function stepped(store) {
  store.steppedAt = Date.now();
  if (store.step) store.step.done = true;
}

/**
 * Writes a buffer whole through a handle: a write may take fewer bytes than given.
 * @param {import('node:fs/promises').FileHandle} fh @param {Buffer} buf @param {string} name  what’s being written, for the error
 * @param {number | null} [at]  where in the file, or null for where the handle is
 */
export async function writeAll(fh, buf, name, at = null) {
  for (let off = 0; off < buf.length; ) {
    const { bytesWritten } = await fh.write(buf, off, buf.length - off, at === null ? null : at + off);
    if (!(bytesWritten > 0)) throw new Error(`${name} took none of the ${buf.length - off} bytes left to write.`);
    off += bytesWritten;
  }
}

/**
 * Appends text at the end of the segment, fsyncing it (and, the first time a commit lands in a fresh segment, the folder)
 * when `sync` says. Throws `fenced()` after any step a reload overtook, so a late completion publishes nothing.
 * @param {import('./store.mjs').Store} store @param {string} text @param {number} gen @param {boolean} sync
 * @param {number} through  the last seq the text carries, for savedThrough
 */
async function append(store, text, gen, sync, through) {
  const fh = await handle(store);
  if (store.generation !== gen) throw fenced();
  stepOn(store, 'the event log’s write');
  await writeAll(fh, Buffer.from(text), `The event log ${store.segment}`);
  stepped(store);
  if (store.generation !== gen) throw fenced();
  if (through > store.writtenThrough) store.writtenThrough = through;
  if (!sync) return;
  stepOn(store, 'the event log’s sync');
  await fh.sync();
  stepped(store);
  if (store.generation !== gen) throw fenced();
  store.savedThrough = store.writtenThrough;
  if (store.freshSegment) {
    stepOn(store, 'the folder’s sync');
    await syncDir(store);
    stepped(store);
    if (store.generation !== gen) throw fenced();
    store.freshSegment = false;
  }
}

/**
 * Applies committed batches in order, all of them before any listener hears, then tells the listeners and resolves. An
 * event the reducer rejects is held as rejected around the others (server/store-reject.mjs), and its commit rejects.
 */
function applyCommits(store, commits) {
  const heard = [];
  for (const c of commits) {
    for (const ev of c.events) {
      const r = store.record(ev);
      heard.push(r.heard);
      if (r.error && !c.rejected) c.rejected = rejectedError(ev.seq, ev.type, r.error);
    }
    if (c.opId !== undefined) store.ops.set(c.opId, c.events.at(-1).seq); // the last seq, as the design says
    // A rejected commit's retry is rejected again; a commit that lands clears any earlier rejection of its opId.
    if (c.opId !== undefined && c.rejected) store.opsRejected.set(c.opId, opRecord(c.rejected.seq, c.rejected.type, c.rejected.cause));
    else if (c.opId !== undefined) store.opsRejected.delete(c.opId);
    store.sinceSnapshot += c.events.length;
  }
  for (const ev of heard) store.notify(ev);
  for (const c of commits) {
    if (c.rejected) {
      c.reject(c.rejected);
      for (const f of c.followers ?? []) f.reject(c.rejected);
      continue;
    }
    c.resolve({ seq: c.events.at(-1).seq, duplicate: false });
    for (const f of c.followers ?? []) f.resolve({ seq: c.events.at(-1).seq, duplicate: true });
  }
}

/** A commit’s events as one log line (designs/508/storage-design.md, “The line format”): the event for one, the array for several. */
const lineOf = (events) => `${JSON.stringify(events.length === 1 ? events[0] : events)}\n`;

/**
 * Numbers a commit’s events, or settles it without a write: a repeat of a known opId resolves `duplicate`, a function
 * that fails or gives no array rejects, no events resolve at once. Returns the events to write, or null.
 * @param {import('./store.mjs').Store} store
 */
function sequenced(store, c) {
  if (c.opId !== undefined && store.ops.has(c.opId)) {
    const no = store.opsRejected.get(c.opId); // a retry of a commit held as rejected is rejected the same way
    if (no) c.reject(rejectedError(no.seq, no.type, no.error));
    else c.resolve({ seq: store.ops.get(c.opId), duplicate: true });
    return null;
  }
  let given;
  try {
    given = typeof c.events === 'function' ? c.events(store.state) : c.events;
    if (!Array.isArray(given)) throw new TypeError('A commit takes an array of events, or a function of the state that returns one.');
    for (const e of given) refuseReserved(e?.type);
  } catch (e) {
    c.reject(e); // the caller’s events are no good: its commit fails, and nothing was numbered
    return null;
  }
  const events = given.map((e) => store.sequence({ type: e.type, data: e.data }));
  if (!events.length) {
    c.resolve({ seq: store.state.seq + store.ahead, duplicate: false });
    return null;
  }
  if (c.opId !== undefined) events[0].op = c.opId;
  return events;
}

/**
 * The first n jobs of the writer’s queue, taken off it in one step. One Array.shift() per job moves every job behind
 * it once V8 can’t trim the array’s start in place, so a run of 100,000 lines held the event loop for seconds, past
 * close()’s bound (open-scale’s #1271 spec on CI).
 * @param {import('./store.mjs').Store} store @param {number} n
 */
const takeHead = (store, n) => store.queue.splice(0, n);

/**
 * Takes the commits at the head of the queue (a function commit only first, so it sees every earlier batch applied),
 * numbers their events, writes one line each, one fsync for all, then applies and resolves them. A failure rejects
 * them and closes the store (fail), unless a reload already overtook this loop.
 * @param {import('./store.mjs').Store} store @param {number} gen
 */
async function writeCommits(store, gen) {
  let n = 0;
  while (store.queue[n]?.commit && !(typeof store.queue[n].commit.events === 'function' && n)) n++;
  const group = takeHead(store, n).map((job) => job.commit);
  const written = [];
  const pending = new Map(); // opId → the commit of this group that writes it
  for (const c of group) {
    const first = c.opId !== undefined ? pending.get(c.opId) : undefined;
    if (first) {
      (first.followers ??= []).push(c); // a repeat queued behind its original gets the original’s result, either way
      continue;
    }
    const events = sequenced(store, c);
    if (!events) continue;
    c.events = events;
    written.push(c);
    if (c.opId !== undefined) pending.set(c.opId, c);
  }
  try {
    if (written.length && store.dir) await append(store, written.map((c) => lineOf(c.events)).join(''), gen, true, written.at(-1).events.at(-1).seq);
    applyCommits(store, written);
  } catch (e) {
    // The numbers these commits took are given back first, so the held emits fail() releases, and every emit after,
    // go on from the applied seq with no gap (critic’s finding on 1a).
    for (const c of written) store.ahead -= c.events.length; // exact while only append() can throw here: applyCommits doesn’t
    if (e.code !== 'ERELOADED') fail(store, e); // the written commits get the same cause as every later one
    for (const c of written) for (const r of [c, ...(c.followers ?? [])]) r.reject(store.writable ? e : store.cause);
  } finally {
    store.waitingCommits -= group.length;
  }
}

/**
 * Writes the held emits at the head of the queue that are heard only once synced (server/store-synced.mjs): numbered,
 * their line written and synced, then applied and heard in order. When that fails they’re dropped, never applied.
 * @param {import('./store.mjs').Store} store @param {number} gen
 */
async function writeSynced(store, gen) {
  let n = 0;
  while (store.queue[n]?.synced) n++;
  const jobs = takeHead(store, n);
  const events = jobs.map((job) => store.sequence(JSON.parse(job.json)));
  const out = new RunLines();
  for (const [i, ev] of events.entries()) out.add(JSON.stringify(ev), jobs[i].run);
  try {
    if (store.dir) await append(store, out.text(), gen, true, events.at(-1).seq);
  } catch (e) {
    if (e.code === 'ERELOADED')
      for (const job of jobs) job.synced.reject(e); // the reload dropped what was held
    else {
      store.ahead -= events.length; // given back before fail() numbers the emits held behind these
      for (let i = 0; i < jobs.length; i++) dropSynced(store);
      fail(store, e);
      for (const job of jobs) job.synced.reject(store.cause);
    }
    return;
  }
  for (const [i, job] of jobs.entries()) store.release(job, events[i]);
  for (const job of jobs) job.synced.resolve();
}

/** Writes the lines at the head of the queue, releasing held emits (numbered and applied now) in their order. */
async function writeLines(store, gen) {
  const out = new RunLines();
  let through = 0;
  let n = 0;
  while ((store.queue[n]?.line !== undefined || store.queue[n]?.held || store.queue[n]?.live) && !store.queue[n].synced) n++;
  // A job a release’s listener queues meanwhile goes behind these, and the loop’s next pass takes it.
  for (const job of takeHead(store, n)) {
    if (job.live) releaseLive(store, job);
    else if (job.held) {
      const line = store.release(job);
      through = job.held.seq;
      if (store.dir) out.add(line, job.run);
    } else {
      out.add(job.line, job.run);
      through = job.seq;
    }
  }
  if (!out.lines.length) return;
  try {
    await append(store, out.text(), gen, false, through);
  } catch (e) {
    if (e.code !== 'ERELOADED') fail(store, e);
  }
}

/** A write that failed closes the store (server/store-retry.mjs). */
function fail(store, e) {
  store.fail(e);
}

/**
 * The writer’s loop: one job, or one group of like jobs, at a time, in queue order, until the queue is empty, the store
 * closes, or its generation moves on.
 * @param {import('./store.mjs').Store} store @param {number} gen  the generation this loop runs as
 */
export async function run(store, gen) {
  while (store.queue.length && store.generation === gen && (store.writable || store.reconciling)) {
    const job = store.queue[0];
    if (job.commit) await writeCommits(store, gen);
    else if (job.synced) await writeSynced(store, gen);
    else if (job.line !== undefined || job.held || job.live) await writeLines(store, gen);
    else if (job.flush) {
      store.queue.shift();
      stepOn(store, 'the final sync');
      await (store.fh ? store.fh.sync() : Promise.resolve()).then(
        () => {
          stepped(store);
          store.savedThrough = store.writtenThrough;
          job.flush.resolve();
        },
        (e) => {
          fail(store, e); // a flush that can’t sync the log is the first failed fsync: the store closes to commits (Q9)
          job.flush.reject(store.cause);
        },
      );
    } else if (job.snapshot) {
      store.queue.shift();
      await snapshotNow(store).then(job.snapshot.resolve, job.snapshot.reject);
    }
    // No snapshot begins once close() has: its rename and pruning would outlive the lock (the integrator’s review of 1a).
    if (
      store.dir &&
      store.writable &&
      !store.retiring &&
      store.generation === gen &&
      store.sinceSnapshot >= store.snapshotEvery &&
      Date.now() >= store.nextSnapshotAt
    )
      await snapshotNow(store).catch(() => {}); // recorded as a warning with a next-attempt time, never a close
  }
}

/**
 * Commits events as one durable line (designs/508/storage-design.md, “The line format”). `events` is an array of `{type, data}`, or a function of the
 * state that gives one, evaluated when the commit is sequenced. Resolves `{ seq, duplicate }` once the line is fsynced;
 * rejects with the cause while the store is closed.
 * @param {import('./store.mjs').Store} store @param {any[] | ((state: any) => any[])} events @param {{ opId?: string, internal?: boolean }} [opts]
 * @returns {Promise<{ seq: number, duplicate: boolean }>}
 */
export function commit(store, events, { opId, internal = false } = {}) {
  // Closed to every caller but the reconciliation Retry runs itself (store.reconcile), which carries `internal`; the
  // outside entry points (the router, the tools, a turn start) never set it, and are gated on `writable` before here.
  if (store.retiring || (!store.writable && !(internal && store.reconciling))) return Promise.reject(store.cause);
  return new Promise((resolve, reject) => {
    store.queue.push({ commit: { events, opId, resolve, reject } });
    store.waitingCommits++;
    sameRun(store); // whose end starts the writer, so the commits of one run share one fsync
  });
}
