// Server-side lag log (#821, server/lag-log.mjs): event-loop stalls, slow requests, late live events,
// bounded owner-only lag.jsonl, and fail-safe disable on error.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLagLog } from '../server/lag-log.mjs';
import { lagActionOf, lagMethodOf, lagRoutePattern } from '../server/lag-names.mjs';
import { liveStreams } from '../server/live-streams.mjs';
import { Store } from '../server/store.mjs';
import { releaseLive, sendLive } from '../server/store-live.mjs';
import { tempDir } from './temp-dirs.mjs';

const readJsonl = (/** @type {string} */ file) =>
  readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));

test('#821 stalls >= 500 ms are recorded with active route, action, store, and streams; 300 ms stalls are not', async () => {
  const dir = tempDir('pb-lag-stall-');
  let clock = 1000;
  let maxNs = 0;
  const monitor = {
    get max() {
      return maxNs;
    },
    enable() {},
    disable() {},
    reset() {
      maxNs = 0;
    },
  };
  const store = { held: 2, waitingCommits: 1, snapshotView: null, liveStreams: 3 };
  const logs = [];
  const lag = createLagLog({ dataDir: dir, now: () => clock, store, monitor, tickMs: 0, log: (l) => logs.push(l) });
  // 300 ms stall while idle: ignored.
  maxNs = 300 * 1e6;
  lag.checkStall();
  // 600 ms stall while /api/state is active: recorded.
  const res = Object.assign(new EventEmitter(), { statusCode: 200, write: () => true, end: () => {} });
  await lag.trackRequest({ url: '/api/state?secret=1', method: 'GET', headers: { 'x-postbox-action': 'switch-project' } }, res, async () => {
    clock += 100;
    maxNs = 600 * 1e6;
    lag.checkStall();
    res.emit('finish');
  });
  await lag.stop();
  const rows = readJsonl(lag.file);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'stall');
  assert.equal(rows[0].ms, 600);
  assert.equal(rows[0].route, '/api/state');
  assert.equal(rows[0].action, 'switch-project');
  assert.deepEqual(rows[0].store, { held: 2, waitingCommits: 1, snapshotting: false });
  assert.equal(rows[0].streams, 3);
  assert.equal(rows[0].inFlight, 1);
  assert.equal(logs.length, 0);
});

test('#821 slow requests record route pattern, size, and allow-listed action (unlisted header becomes other)', async () => {
  const dir = tempDir('pb-lag-req-');
  let clock = 5000;
  const lag = createLagLog({ dataDir: dir, now: () => clock, tickMs: 0, monitor: { max: 0, enable() {}, disable() {}, reset() {} }, log: () => {} });

  // 300 ms request: not recorded.
  const fast = Object.assign(new EventEmitter(), { statusCode: 200, write: () => true, end: () => {} });
  await lag.trackRequest({ url: '/api/threads/th_secret123/work/git?q=foo', method: 'GET', headers: { 'x-postbox-action': 'open-thread' } }, fast, async () => {
    clock += 300;
    fast.end('ok');
    fast.emit('finish');
  });

  // 600 ms request with unlisted action header and arbitrary method: recorded as 'other' / 'OTHER' without id/query.
  const slow = Object.assign(new EventEmitter(), { statusCode: 200, write: () => true, end: () => {} });
  await lag.trackRequest(
    { url: '/api/threads/th_secret123/work/git?secret=7f3a', method: 'BAD_METHOD_secret', headers: { 'x-postbox-action': 'secret-action' } },
    slow,
    async () => {
      clock += 600;
      slow.end(Buffer.alloc(128));
      slow.emit('finish');
    },
  );
  await lag.stop();
  const rows = readJsonl(lag.file);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'request');
  assert.equal(rows[0].route, '/api/threads/:id/work/git');
  assert.equal(rows[0].method, 'OTHER');
  assert.equal(rows[0].action, 'other');
  assert.equal(lagMethodOf('post'), 'POST');
  assert.equal(lagMethodOf('CUSTOM'), 'OTHER');
  assert.equal(rows[0].bytes, 128);
  assert.equal(rows[0].ms, 600);
  assert.equal(readFileSync(lag.file, 'utf8').includes('secret'), false);
});

test('#821 late live events >= 500 ms are recorded and bounded log trims oldest lines while staying owner-only', async () => {
  const dir = tempDir('pb-lag-bound-');
  const lag = createLagLog({
    dataDir: dir,
    maxBytes: 220,
    now: () => 9000,
    tickMs: 0,
    monitor: { max: 0, enable() {}, disable() {}, reset() {} },
    log: () => {},
  });
  lag.recordLiveEvent({ delayMs: 200, type: 'ignored' });
  for (let i = 0; i < 6; i++) lag.recordLiveEvent({ delayMs: 500 + i, type: `ev_${i}` });
  await lag.stop();
  const raw = readFileSync(lag.file, 'utf8');
  assert.ok(Buffer.byteLength(raw, 'utf8') <= 220, `expected bounded log <= 220 bytes, got ${Buffer.byteLength(raw, 'utf8')}`);
  const rows = readJsonl(lag.file);
  assert.ok(rows.length >= 1 && rows.at(-1).type === 'ev_5', 'keeps newest entries');
  assert.equal(
    rows.some((r) => r.type === 'ignored'),
    false,
  );
  const mode = statSync(lag.file).mode & 0o777;
  assert.equal(mode, 0o600, 'lag.jsonl is owner-only');
  const dirMode = statSync(join(dir, 'logs')).mode & 0o777;
  assert.equal(dirMode, 0o700, 'logs dir is owner-only');
});

test('#821 lagActionOf and lagRoutePattern sanitize inputs, and a failing monitor disables logging without throwing', async () => {
  assert.equal(lagActionOf('switch-project'), 'switch-project');
  assert.equal(lagActionOf('arbitrary-header'), 'other');
  assert.equal(lagRoutePattern('/api/conversations/co_123?foo=bar'), '/api/conversations/:id');
  const logs = [];
  const lag = createLagLog({
    file: '/nonexistent\0bad/lag.jsonl',
    tickMs: 0,
    monitor: {
      enable() {
        throw new Error('monitor broke');
      },
      disable() {},
    },
    log: (l) => logs.push(l),
  });
  assert.equal(lag.isOff(), true);
  assert.match(logs[0] ?? '', /turned off lag logging/);
  await lag.stop();
});

test('#821 /api/stream is excluded from slow-request logging, and held store emits/live frames measure delay from creation', async () => {
  const dir = tempDir('pb-lag-stream-');
  const store = new Store(null);
  let clock = Date.now();
  const lag = createLagLog({ dataDir: dir, now: () => clock, store, tickMs: 0, monitor: { max: 0, enable() {}, disable() {}, reset() {} }, log: () => {} });
  // Closing a long-lived /api/stream after 500 ms does not record a slow request.
  const sseRes = Object.assign(new EventEmitter(), { statusCode: 200, getHeader: () => 'text/event-stream', write: () => true, end: () => {} });
  await lag.trackRequest({ url: '/api/stream?since=0', method: 'GET', headers: {} }, sseRes, async () => {
    clock += 1000;
    sseRes.emit('finish');
  });
  const { stop } = liveStreams(store, undefined, { now: () => clock, running: { all: () => [] }, lagLog: lag });
  // Held store.emit -> store.release: delay is measured from store.emit() through trackStore, not from notify().
  store.waitingCommits = 1;
  store.emit('project', { id: 'pr_secret', name: 'SecretProject', folder: '/srv/secret/path' });
  const heldEmitJob = store.queue.shift();
  store.waitingCommits = 0;
  clock += 650;
  store.release(heldEmitJob);
  // Held sendLive -> releaseLive: delay is measured from sendLive() through store-live.mjs.
  const q = [];
  const heldStore = { waitingCommits: 1, writable: true, queue: q, pump() {} };
  sendLive(heldStore, { kind: 'step', threadId: 'th_1', step: { id: 'st_1' } });
  clock += 700;
  releaseLive(store, q[0]);
  stop();
  await lag.stop();
  const rows = readJsonl(lag.file);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].kind, 'live-event');
  assert.equal(rows[0].type, 'project');
  assert.ok(rows[0].ms >= 650);
  assert.equal(rows[1].kind, 'live-event');
  assert.equal(rows[1].type, 'step');
  assert.ok(rows[1].ms >= 700);
  assert.equal(readFileSync(lag.file, 'utf8').includes('SecretProject'), false);
  assert.equal(readFileSync(lag.file, 'utf8').includes('/srv/secret/path'), false);
  await store.close();
});

test('#821 a burst of 2,000 late events with a full log stays bounded, prints no per-event lines, and finishes fast', async () => {
  const dir = tempDir('pb-lag-burst-');
  const maxBytes = 1024 * 1024;
  const logged = [];
  const lag = createLagLog({
    dataDir: dir,
    maxBytes,
    tickMs: 0,
    monitor: { max: 0, enable() {}, disable() {}, reset() {} },
    log: (l) => logged.push(l),
  });
  // Pre-fill the log to ~1 MiB so the burst exercises trimming under cap.
  const pad = `${JSON.stringify({ kind: 'stall', at: 1, ms: 600, pad: 'x'.repeat(900) })}\n`.repeat(1100);
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(join(dir, 'logs'), { recursive: true, mode: 0o700 });
  writeFileSync(lag.file, pad, { mode: 0o600 });

  const start = performance.now();
  for (let i = 0; i < 2000; i++) lag.recordLiveEvent({ delayMs: 650, type: 'message' });
  await lag.stop();
  const elapsedMs = performance.now() - start;

  assert.equal(logged.length, 0);
  assert.ok(statSync(lag.file).size <= maxBytes);
  assert.ok(elapsedMs < 1000, `expected < 1000 ms for 2,000 burst events, got ${elapsedMs.toFixed(1)} ms`);
});

test('#821 existing nonempty lag.jsonl is tightened to 0o600 and active request stays tracked until finish/close', async () => {
  const dir = tempDir('pb-lag-perm-');
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(join(dir, 'logs'), { recursive: true, mode: 0o700 });
  const lagFile = join(dir, 'logs', 'lag.jsonl');
  writeFileSync(lagFile, '{"kind":"stall","at":1,"ms":500}\n', { mode: 0o644 });

  let maxNs = 0;
  const clock = 1000;
  const lag = createLagLog({
    dataDir: dir,
    now: () => clock,
    tickMs: 0,
    monitor: {
      get max() {
        return maxNs;
      },
      enable() {},
      disable() {},
      reset() {
        maxNs = 0;
      },
    },
    log: () => {},
  });
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    writableEnded: false,
    writableFinished: false,
    write: () => true,
    end() {
      this.writableEnded = true;
    },
  });
  // Handler calls end() and returns before 'finish' fires: entry must remain active until 'finish'.
  await lag.trackRequest({ url: '/api/state', method: 'GET', headers: { 'x-postbox-action': 'open-conversation' } }, res, async () => {
    res.end();
  });
  maxNs = 600 * 1e6;
  lag.checkStall();
  res.writableFinished = true;
  res.emit('finish');
  await lag.stop();

  if (process.platform !== 'win32') assert.equal(statSync(lag.file).mode & 0o777, 0o600);
  const rows = readJsonl(lag.file);
  const stall = rows.at(-1);
  assert.equal(stall.kind, 'stall');
  assert.equal(stall.route, '/api/state');
  assert.equal(stall.action, 'open-conversation');
  assert.equal(stall.inFlight, 1);
});
