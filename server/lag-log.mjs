// Server-side lag log (#821): records event-loop stalls, slow requests, and late live events of 500 ms or more into
// <dataDir>/logs/lag.jsonl, bounded in size and readable only by its owner. Never throws to callers or slows requests.

import { appendFile, chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';

export const LAG_THRESHOLD_MS = 500;
const DEFAULT_MAX_BYTES = 1024 * 1024;
const DEFAULT_TICK_MS = 200;

/** Maps a store event object delivered to listeners to the timestamp when store.emit() created it. @type {WeakMap<object, number>} */
export const eventMadeAt = new WeakMap();

export const LAG_ACTIONS = new Set(['switch-project', 'open-conversation', 'open-thread', 'close-thread', 'send', 'type', 'page-transcript', 'answer-block']);

export const LAG_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS', 'PATCH']);

/** Keep only allowed action names; anything else becomes 'other' so no caller text reaches the log. @param {unknown} v */
export function lagActionOf(v) {
  return typeof v === 'string' && LAG_ACTIONS.has(v) ? v : 'other';
}

/** Keep only standard HTTP method names; anything else becomes 'OTHER' so no caller text reaches the log. @param {unknown} v */
export function lagMethodOf(v) {
  const m = typeof v === 'string' ? v.toUpperCase() : '';
  return LAG_METHODS.has(m) ? m : 'OTHER';
}

/** @type {readonly [RegExp, string][]} */
const ROUTE_PATTERNS = [
  [/^\/$/, '/'],
  [/^\/index\.html$/, '/index.html'],
  [/^\/health$/, '/health'],
  [/^\/mcp$/, '/mcp'],
  [/^\/favicon\.svg$/, '/favicon.svg'],
  [/^\/media\/.+$/, '/media/:file'],
  [/^\/sandbox\/app\/[^/]+\/[^/]+$/, '/sandbox/app/:id/:version'],
  [/^\/sandbox\/diagram\/[^/]+$/, '/sandbox/diagram/:id'],
  [/^\/api\/state$/, '/api/state'],
  [/^\/api\/stream$/, '/api/stream'],
  [/^\/api\/permissions$/, '/api/permissions'],
  [/^\/api\/store\/retry$/, '/api/store/retry'],
  [/^\/api\/threads\/[^/]+\/work\/git$/, '/api/threads/:id/work/git'],
  [/^\/api\/threads\/[^/]+\/work\/files\/[^/]+\/diff$/, '/api/threads/:id/work/files/:file/diff'],
  [/^\/api\/threads\/[^/]+\/work\/commands\/[^/]+\/output$/, '/api/threads/:id/work/commands/:id/output'],
  [/^\/api\/threads\/[^/]+\/(.+)$/, '/api/threads/:id/:rest'],
  [/^\/api\/threads\/[^/]+$/, '/api/threads/:id'],
  [/^\/api\/conversations\/[^/]+$/, '/api/conversations/:id'],
  [/^\/api\/sessions\/[^/]+$/, '/api/sessions/:id'],
  [/^\/api\/projects\/[^/]+$/, '/api/projects/:id'],
  [/^\/api\/personas\/[^/]+$/, '/api/personas/:id'],
  [/^\/api\/assets\/[^/]+$/, '/api/assets/:id'],
  [/^\/api\/apps\/[^/]+$/, '/api/apps/:id'],
  [/^\/api\/[^/]+$/, '/api/:route'],
];

/** Normalizes a URL pathname to a fixed route pattern so no query strings or ids reach the log. @param {string} path */
export function lagRoutePattern(path) {
  const clean = String(path || '/').split('?')[0];
  for (const [re, pattern] of ROUTE_PATTERNS) if (re.test(clean)) return pattern;
  if (clean.startsWith('/app/')) return '/app/:asset';
  return '/other';
}

/** Drops oldest lines until the newline-joined UTF-8 byte length fits `maxBytes` (keeping at least the newest line). */
function trimLines(lines, maxBytes) {
  const lens = lines.map((l) => Buffer.byteLength(l, 'utf8') + 1);
  let total = lens.reduce((a, b) => a + b, 0);
  let start = 0;
  while (start < lines.length - 1 && total > maxBytes) total -= lens[start++];
  return start ? lines.slice(start) : lines;
}

/** Atomically replaces `file` with `content` and mode 0o600. */
async function writeAtomic(file, content) {
  const tmp = `${file}.tmp-${process.pid}`;
  await writeFile(tmp, content, { mode: 0o600 });
  await chmod(tmp, 0o600).catch(() => {});
  await rename(tmp, file);
  const st = await stat(file).catch(() => null);
  if (st && (st.mode & 0o777) !== 0o600) await chmod(file, 0o600).catch(() => {});
}

/** Creates a batched, append-only writer that trims only when `maxBytes` would be exceeded. */
function makeBatchWriter(file, maxBytes) {
  let dirReady = false;
  let size = -1;
  return async (/** @type {string[]} */ batch) => {
    if (!dirReady) {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      dirReady = true;
    }
    if (size < 0) {
      const st = await stat(file).catch(() => null);
      size = st?.size ?? 0;
      if (st && (st.mode & 0o777) !== 0o600) await chmod(file, 0o600).catch(() => {});
    }
    const chunk = `${batch.join('\n')}\n`;
    const chunkBytes = Buffer.byteLength(chunk, 'utf8');
    if (chunkBytes > maxBytes) {
      const out = `${trimLines(batch, maxBytes).join('\n')}\n`;
      await writeAtomic(file, out);
      size = Buffer.byteLength(out, 'utf8');
    } else if (size + chunkBytes <= maxBytes) {
      const created = size === 0;
      await appendFile(file, chunk, { mode: 0o600 });
      if (created) await chmod(file, 0o600).catch(() => {});
      size += chunkBytes;
    } else {
      const existing = await readFile(file, 'utf8').catch(() => '');
      const combined = existing ? `${existing.endsWith('\n') ? existing : `${existing}\n`}${chunk}` : chunk;
      const out = `${trimLines(combined.split('\n').filter(Boolean), maxBytes).join('\n')}\n`;
      await writeAtomic(file, out);
      size = Buffer.byteLength(out, 'utf8');
    }
  };
}

/** Counts response bytes written on `res` without altering its behavior. @param {any} res @param {(n: number) => void} add */
function countResponseBytes(res, add) {
  for (const method of ['write', 'end']) {
    const orig = res[method]?.bind(res);
    if (!orig) continue;
    res[method] = (/** @type {any} */ chunk, /** @type {any} */ ...rest) => {
      if (chunk) add(Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk)));
      return orig(chunk, ...rest);
    };
  }
}

/** Builds the request tracker for createLagLog. */
function makeRequestTracker({ active, now, thresholdMs, write, isOff }) {
  return (/** @type {any} */ req, /** @type {any} */ res, /** @type {() => Promise<void>} */ fn) => {
    const route = lagRoutePattern(String(req.url ?? '/'));
    if (isOff() || route === '/api/stream') return fn();
    const entry = {
      route,
      action: lagActionOf(req.headers?.['x-postbox-action']),
      startedAt: now(),
    };
    active.add(entry);
    let bytes = 0;
    countResponseBytes(res, (n) => {
      bytes += n;
    });
    const done = () => active.delete(entry);
    res.once?.('close', done);
    res.once?.('finish', () => {
      done();
      if (String(res.getHeader?.('content-type') ?? '').includes('text/event-stream')) return;
      const ms = now() - entry.startedAt;
      if (ms >= thresholdMs)
        write({
          kind: 'request',
          at: now(),
          route: entry.route,
          method: lagMethodOf(req.method),
          status: res.statusCode ?? 200,
          ms: Math.round(ms),
          action: entry.action,
          bytes,
        });
    });
    return Promise.resolve(fn())
      .catch((e) => {
        done();
        throw e;
      })
      .finally(() => {
        if (!res.once || res.writableFinished || res.destroyed) done();
      });
  };
}

/** Builds the event-loop stall checker for createLagLog. */
function makeStallChecker({ loop, active, store, streams, now, thresholdMs, write, disable, isOff }) {
  return () => {
    if (isOff() || !loop) return;
    try {
      const ms = Number(loop.max) / 1e6;
      loop.reset?.();
      if (!Number.isFinite(ms) || ms < thresholdMs) return;
      const current = [...active].at(-1) ?? null;
      write({
        kind: 'stall',
        at: now(),
        ms: Math.round(ms),
        route: current?.route ?? null,
        action: current?.action ?? 'other',
        store: { held: store?.held ?? 0, waitingCommits: store?.waitingCommits ?? 0, snapshotting: Boolean(store?.snapshotView) },
        streams: streams?.size ?? store?.liveStreams ?? 0,
        inFlight: active.size,
      });
    } catch (e) {
      disable(e);
    }
  };
}

/** Batches pending JSONL lines into a single sequential flush loop. */
function makeFlusher(file, maxBytes, onError) {
  const writeBatch = file ? makeBatchWriter(file, maxBytes) : null;
  /** @type {string[]} */
  const pending = [];
  let broken = false;
  let flushing = false;
  let queue = Promise.resolve();
  const flush = async () => {
    try {
      while (pending.length && !broken && writeBatch) await writeBatch(pending.splice(0));
    } finally {
      flushing = false;
    }
  };
  const schedule = () => {
    if (flushing || !pending.length || broken || !writeBatch) return;
    flushing = true;
    queue = queue.then(flush).catch(onError);
  };
  return {
    push(/** @type {string} */ line) {
      if (!broken) {
        pending.push(line);
        schedule();
      }
    },
    async stop() {
      schedule();
      await queue;
    },
    abort() {
      broken = true;
      pending.length = 0;
    },
  };
}

/**
 * Creates a bounded server-side lag logger at `<dataDir>/logs/lag.jsonl`.
 * @param {{ dataDir?: string | null, file?: string, maxBytes?: number, thresholdMs?: number, tickMs?: number,
 *   now?: () => number, store?: any, streams?: Set<any> | null, monitor?: any, log?: (line: string) => void }} [o]
 */
export function createLagLog({
  dataDir = null,
  file = dataDir ? join(dataDir, 'logs', 'lag.jsonl') : '',
  maxBytes = DEFAULT_MAX_BYTES,
  thresholdMs = LAG_THRESHOLD_MS,
  tickMs = DEFAULT_TICK_MS,
  now = Date.now,
  store = null,
  streams = null,
  monitor = null,
  log = (l) => console.error(l),
} = {}) {
  let off = !file;
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let tick;
  /** @type {Set<{ route: string, action: string, startedAt: number }>} */
  const active = new Set();
  const loop = monitor ?? (off ? null : monitorEventLoopDelay({ resolution: 20 }));

  const disable = (/** @type {unknown} */ err) => {
    if (off && flusher.aborted) return;
    off = true;
    flusher.aborted = true;
    flusher.abort();
    clearInterval(tick);
    try {
      loop?.disable?.();
    } catch {} // best-effort cleanup on disable
    log(`Postbox turned off lag logging after an error: ${err instanceof Error ? err.message : String(err)}`);
  };
  const flusher = makeFlusher(file, maxBytes, disable);

  const write = (/** @type {Record<string, any>} */ record) => {
    if (!off) flusher.push(JSON.stringify(record));
  };

  const checkStall = makeStallChecker({ loop, active, store, streams, now, thresholdMs, write, disable, isOff: () => off });
  try {
    loop?.enable?.();
  } catch (e) {
    disable(e);
  }
  tick = !off && loop && tickMs > 0 ? setInterval(checkStall, tickMs) : undefined;
  tick?.unref?.();

  const trackRequest = makeRequestTracker({ active, now, thresholdMs, write, isOff: () => off });
  const recordLiveEvent = (/** @type {{ delayMs: number, type?: string }} */ { delayMs, type = 'event' }) => {
    if (!off && delayMs >= thresholdMs) write({ kind: 'live-event', at: now(), ms: Math.round(delayMs), type: String(type) });
  };
  const stop = async () => {
    off = true;
    clearInterval(tick);
    try {
      loop?.disable?.();
    } catch {} // best-effort cleanup on stop
    await flusher.stop();
  };
  return { checkStall, trackRequest, recordLiveEvent, stop, file, isOff: () => off };
}
