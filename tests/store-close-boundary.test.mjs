// close()’s boundary and its bound (designs/architecture/store.md, “When a write fails”, I3c; gpt’s and critic’s
// findings on 1b). The boundary is drawn before close()’s first await, so a Retry asked for in that gap is refused
// before it reads the folder, even when the failed store holds no descriptor and no writer runs (gpt’s second repro: a
// failed log open). The bound decides only what the caller is told: a Retry that never settles makes close() reject
// with the lock KEPT, since a flag can’t cancel I/O already handed to the disk; the process’s exit releases the lock,
// and the next start takes it over.
import assert from 'node:assert/strict';
import * as realFs from 'node:fs/promises';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { LOCK } from '../server/store-lock.mjs';
import { disk } from './store-jsonl-fixture.mjs';
import { eio, hold, logDisk, thread, tmp } from './store-retry-fixture.mjs';

test('a failed store with no descriptor: close() then reload() at once; the Retry reads nothing, and the next owner’s half-written line is never trimmed', async () => {
  const dir = await tmp();
  const seed = await new Store(dir).load();
  await seed.commit([thread('before')], { opId: 'before' });
  await seed.close();
  let failOpen = true;
  let closing = false;
  const readsAfterClose = [];
  const aio = disk({
    async open(path, flags, ...args) {
      const name = String(path).split('/').at(-1);
      // Recovery reads the snapshot and the segments by opening them to read (#1180), so that’s a read too.
      if (flags === 'r' && closing && /snapshot|events/.test(name)) readsAfterClose.push(name);
      if (flags !== 'r' && failOpen && /events-\d+\.jsonl$/.test(String(path))) {
        failOpen = false;
        throw eio('failed opening log');
      }
      return realFs.open(path, flags, ...args);
    },
    async readFile(path, ...args) {
      const name = String(path).split('/').at(-1);
      if (closing && /snapshot|events/.test(name)) readsAfterClose.push(name); // the lock’s own read at release is not recovery
      return realFs.readFile(path, ...args);
    },
  });
  const a = await new Store(dir, { io: aio }).load();
  await assert.rejects(a.commit([thread('failed')], { opId: 'failed' }), /EIO/);
  await a.running; // the failed writer has settled: no descriptor, no writer, no Retry
  assert.equal(a.fh, null);
  closing = true;
  const closed = a.close();
  await assert.rejects(a.reload(), /closed/);
  await closed;
  assert.deepEqual(readsAfterClose, [], 'no recovery read happened once close() began');
  // B owns the folder and writes a commit in two halves.
  const bFaults = {};
  const b = await new Store(dir, { io: logDisk(bFaults) }).load();
  let finish;
  const half = new Promise((r) => {
    finish = r;
  });
  bFaults.write = async (handle, buf, off, len) => {
    bFaults.write = null;
    const first = await handle.write(buf, off, Math.floor(len / 2));
    await half;
    const rest = await handle.write(buf, off + first.bytesWritten, len - first.bytesWritten);
    return { bytesWritten: first.bytesWritten + rest.bytesWritten };
  };
  const commit = b.commit([thread('acknowledged-by-b')], { opId: 'b1' });
  await new Promise((r) => setTimeout(r, 20));
  finish();
  assert.deepEqual(await commit, { seq: 2, duplicate: false });
  await b.close();
  const c = await new Store(dir).load();
  assert.deepEqual(Object.keys(c.state.threads).sort(), ['acknowledged-by-b', 'before'], 'the restart loads cleanly');
  await c.close();
});

test('a Retry whose barrier never resolves: close() rejects within the bound, keeps the lock, and a second store is refused', async () => {
  const dir = await tmp();
  const faults = {};
  const a = await new Store(dir, { io: logDisk(faults), retryBoundMs: 50 }).load();
  a.emit('thread', { id: 't1', members: [] });
  await a.flush();
  faults.sync = () => Promise.reject(eio('disk sync refused'));
  await assert.rejects(a.commit([thread('x')], { opId: 'x' }), /EIO/);
  const barrier = hold(); // the barrier’s fsync doesn’t answer until the spec says so
  faults.sync = barrier.wait;
  const retried = a.reload().catch((e) => e.code);
  await barrier.reached;
  const t0 = Date.now();
  await assert.rejects(a.close(), /can’t close.*a disk step hasn’t finished.*Stop the process/);
  assert.ok(Date.now() - t0 < 1000, 'close() answered within the bound');
  assert.equal(a.closed, true);
  assert.equal(a.writable, false);
  assert.ok(a.lock, 'the lock is kept: I/O already handed to the disk may still land');
  assert.ok((await realFs.readdir(dir)).includes(LOCK));
  await assert.rejects(new Store(dir).load(), /Another Postbox store \(process \d+\) holds/);
  await assert.rejects(a.commit([thread('late')], { opId: 'late' }), /can’t close/, 'a late commit hears why');
  // The disk answers at last: the Retry finds the store retiring and installs nothing.
  barrier.release();
  assert.equal(await retried, 'ECLOSED');
  assert.equal(a.writable, false);
  assert.ok(a.lock, 'still held: only the process’s exit releases it');
});

test('a plain emit then close(): the final flush syncs the log once, savedThrough reaches seq, and the lock is released', async () => {
  const dir = await tmp();
  const faults = {};
  let syncs = 0;
  faults.sync = async () => {
    syncs++;
  };
  const a = await new Store(dir, { io: logDisk(faults) }).load();
  a.emit('thread', { id: 't1', members: [] });
  await a.running; // the writer pass has drained the queue; the line is appended, not yet synced
  assert.deepEqual({ seq: a.state.seq, savedThrough: a.status.savedThrough, queue: a.queue.length }, { seq: 1, savedThrough: 0, queue: 0 });
  await a.close();
  assert.equal(syncs, 1, 'close() synced the log although the queue was empty');
  assert.equal(a.status.savedThrough, 1);
  assert.equal(a.lock, null);
  const b = await new Store(dir).load();
  assert.ok(b.state.threads.t1);
  await b.close();
});

test('the final sync fails: close() rejects with the cause and keeps the lock, since the log may not be durable', async () => {
  const dir = await tmp();
  const faults = {};
  const a = await new Store(dir, { io: logDisk(faults) }).load();
  a.emit('thread', { id: 't1', members: [] });
  await a.running;
  faults.sync = () => Promise.reject(eio('disk sync refused'));
  await assert.rejects(a.close(), /can’t close: its last sync failed \(EIO\): disk sync refused.*Stop the process/);
  assert.equal(a.closed, true);
  assert.ok(a.lock, 'the lock is kept');
  assert.ok((await realFs.readdir(dir)).includes(LOCK));
  await assert.rejects(new Store(dir).load(), /Another Postbox store/);
});

test('close() begun before a reconciliation times out waits for the listener the Retry then detaches: it rejects with the lock kept while the listener runs, and a later close releases', async () => {
  const dir = await tmp();
  const faults = {};
  const a = await new Store(dir, { io: logDisk(faults), retryBoundMs: 50 }).load();
  a.emit('thread', { id: 't1', members: [] });
  await a.flush();
  faults.sync = () => Promise.reject(eio('disk sync refused'));
  await assert.rejects(a.commit([thread('x')], { opId: 'x' }), /EIO/);
  faults.sync = null;
  let release = () => {};
  const held = new Promise((r) => {
    release = () => r(undefined);
  });
  a.onReload(() => held);
  const retried = a.reload().catch((e) => e.code);
  for (let i = 0; i < 200 && !a.reconciling; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(a.lateReconcile, null, 'close() begins before the timeout: nothing is detached yet');
  await assert.rejects(a.close(), /can’t close.*a disk step hasn’t finished/);
  assert.equal(await retried, 'ETIMEDOUT');
  assert.ok(a.lateReconcile, 'the Retry detached its listener meanwhile');
  assert.ok(a.lock, 'the lock is kept while the listener still runs');
  await assert.rejects(new Store(dir).load(), /Another Postbox store/);
  release();
  await a.lateReconcile;
  await a.close(); // a cleanup close once the listener has settled
  assert.equal(a.lock, null, 'released');
  const b = await new Store(dir).load();
  assert.ok(b.state.threads.t1);
  await b.close();
});

test('one write lands, then the disk hangs: close() gives up the bound after that write, not a whole window later', async () => {
  // Progress was checked only at the end of each window, so a write landing early in one bought a whole new window:
  // a hang right after it took two to three times the bound to fail (the integrator’s review of #1324).
  const dir = await tmp();
  const faults = {};
  const a = await new Store(dir, { io: logDisk(faults), retryBoundMs: 1000 }).load();
  let writes = 0;
  faults.write = (handle, ...args) => (++writes === 1 ? handle.write(...args) : new Promise(() => {})); // then nothing answers
  a.emit('thread', { id: 'e0', members: [] });
  a.commit([thread('c0')], { opId: 'c0' }).catch(() => {}); // rejected as the store gives up
  const t0 = Date.now();
  await assert.rejects(a.close(), /can’t close.*a disk step hasn’t finished/);
  const took = Date.now() - t0;
  assert.equal(writes, 2, 'the first write landed, and the second hung');
  // The old rule took at least twice the bound; 700 ms of slack covers a loaded event loop running late.
  assert.ok(took < 1700, `close() gave up after ${took} ms, against a 1,000 ms bound`);
});

test('a slow disk that keeps answering: close() waits past its bound while each write lands, and closes with every event durable (#1314)', async () => {
  // The bound is “no progress for retryBoundMs”, not retryBoundMs in all: a writer pass of twenty writes of 60 ms each
  // runs well past a 400 ms bound, yet every write is the disk answering, well within the bound of the last.
  const dir = await tmp();
  const faults = {};
  const a = await new Store(dir, { io: logDisk(faults), retryBoundMs: 400 }).load();
  faults.write = async (handle, ...args) => {
    await new Promise((r) => setTimeout(r, 60));
    return handle.write(...args);
  };
  const commits = [];
  for (let i = 0; i < 10; i++) {
    a.emit('thread', { id: `e${i}`, members: [] });
    commits.push(a.commit([thread(`c${i}`)], { opId: `c${i}` }));
  }
  const t0 = Date.now();
  await a.close();
  assert.ok(Date.now() - t0 > 400, 'the pass ran past the bound');
  await Promise.all(commits);
  assert.equal(a.lock, null, 'released');
  const b = await new Store(dir).load();
  assert.equal(Object.keys(b.state.threads).length, 20, 'all ten commits and ten emits');
  await b.close();
});
