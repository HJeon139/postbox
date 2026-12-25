// Postbox’s HTTP server: how long it keeps an idle connection, how long a request may take, and how it closes
// (designs/architecture/security-boundaries.md, “This computer alone”).

import { createServer } from 'node:http';

/** How long an idle connection stays open, in ms: past the 90 s Go’s and hyper’s clients pool one for. */
export const KEEP_ALIVE_MS = 120_000;

/**
 * How long a request’s headers may take to arrive, in ms: Node’s own default, set here so it’s a decision. With the
 * whole-request limit off (below), this is what ends a client that sends its headers a byte at a time (slowloris).
 */
export const HEADERS_TIMEOUT_MS = 60_000;

/**
 * How far a request body must get in each window, or its connection is closed (#2022): 64 KB in 30 s, about 2 KB a
 * second. Every request body is held to it from the moment it arrives until all of it has, read or not (httpServer):
 * with no whole-request limit, a client could otherwise drip one forever.
 */
export const BODY_PROGRESS = Object.freeze({ ms: 30_000, minBytes: 64 * 1024 });

/**
 * Postbox’s HTTP server for this request handler: no limit on a whole request’s time, and every request whose body is
 * still arriving, read or not, held to BODY_PROGRESS until all of it has (#2022). Set as properties: given to
 * createServer, `requestTimeout: 0` also zeroes headersTimeout’s default.
 * @param {import('node:http').RequestListener} handle
 * @param {{ headersTimeoutMs?: number, checkIntervalMs?: number, progress?: { ms: number, minBytes: number } }} [opts]
 *   for tests: the limits, scaled down, and how often Node checks the headers’
 */
export function httpServer(handle, { headersTimeoutMs = HEADERS_TIMEOUT_MS, checkIntervalMs, progress = BODY_PROGRESS } = {}) {
  const going = new Set();
  const server = createServer(checkIntervalMs ? { connectionsCheckingInterval: checkIntervalMs } : {}, (req, res) => {
    watchBody(req, progress);
    going.add(res);
    res.once('close', () => going.delete(res));
    return handle(req, res);
  });
  unfinished.set(server, going);
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  server.requestTimeout = 0;
  server.headersTimeout = headersTimeoutMs;
  return server;
}

/** How often a server that closes looks for answers nobody reads, in ms: one has at least this long to end. */
const CLOSE_LOOK_MS = 2000;

/** The answers each server hasn’t finished sending. @type {WeakMap<import('node:http').Server, Set<import('node:http').ServerResponse>>} */
const unfinished = new WeakMap();

/**
 * Stops the server once its connections end: an idle one at once, and one whose response is still going about a second
 * after that response ends (Node’s keep-alive buffer), not KEEP_ALIVE_MS later. An answer still being sent from one
 * look to the next is cut off (#2219); one whose request is still arriving never is, nor one not answered yet.
 * @param {import('node:http').Server} server @param {{ lookMs?: number }} [opts]  lookMs: for tests @returns {Promise<void>}
 */
export function closeServer(server, { lookMs = CLOSE_LOOK_MS } = {}) {
  server.keepAliveTimeout = 1;
  const sending = () => [...(unfinished.get(server) ?? [])].filter((res) => res.headersSent && res.req.complete);
  let before = new Set(sending());
  const look = setInterval(() => {
    const now = sending();
    for (const res of now) if (before.has(res)) res.destroy();
    before = new Set(now);
  }, lookMs);
  return new Promise((ok) =>
    server.close(() => {
      clearInterval(look);
      ok();
    }),
  );
}

/**
 * A request whose body is still arriving must move it on by `minBytes` each window, read from the socket’s own count,
 * until all of it has arrived, or the connection is closed. @param {import('node:http').IncomingMessage} req
 * @param {{ ms: number, minBytes: number }} progress
 */
function watchBody(req, progress) {
  let seen = req.socket.bytesRead;
  const watch = setInterval(() => {
    // Arrived whole, read or not: a bodyless request, the event stream’s GET included, is at its first tick.
    if (req.complete) return clearInterval(watch);
    if (req.socket.bytesRead - seen < progress.minBytes) req.destroy();
    seen = req.socket.bytesRead;
  }, progress.ms);
  const stop = () => clearInterval(watch);
  req.once('end', stop);
  req.once('close', stop);
}
