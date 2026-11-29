// Postbox’s HTTP server, with how long it keeps an idle connection (#1726). Node’s default closes one idle 5 s (plus a
// 1 s buffer), and a client that reuses it at that moment gets ECONNRESET: Playwright’s request context did, on CI.
// Go’s and Rust’s hyper clients, which an agent’s MCP client may be, keep one 90 s without reading the Keep-Alive hint,
// and a tool call is a POST nothing retries. So an idle connection stays open longer than they keep it. To close,
// closeServer drops that time first: close() ends only the connections idle at that moment, and one whose response was
// still going would otherwise wait out the whole time before the quit could finish.

import { createServer } from 'node:http';

/** How long an idle connection stays open, in ms: past the 90 s Go’s and hyper’s clients pool one for. */
export const KEEP_ALIVE_MS = 120_000;

/**
 * How long a request’s headers may take to arrive, in ms: Node’s own default, set here so it’s a decision. With the
 * whole-request limit off (below), this is what ends a client that sends its headers a byte at a time (slowloris).
 */
export const HEADERS_TIMEOUT_MS = 60_000;

/**
 * Postbox’s HTTP server for this request handler. No limit on a whole request’s time (#2022, the owner’s choice of
 * 29 November 2026): Node’s 300 s default capped an upload by link speed, about 750 MB on a 20 Mbit/s uplink, and
 * didn’t stop a slow client, which only had to open a new connection. Each body has a deadline of its own instead:
 * a JSON body’s whole time (request-body.mjs), and an upload’s progress (upload.mjs). Set as properties: given to
 * createServer, `requestTimeout: 0` also zeroes headersTimeout’s default.
 * @param {import('node:http').RequestListener} handle
 * @param {{ headersTimeoutMs?: number, checkIntervalMs?: number }} [opts]  for tests: how often Node checks them
 */
export function httpServer(handle, { headersTimeoutMs = HEADERS_TIMEOUT_MS, checkIntervalMs } = {}) {
  const server = createServer(checkIntervalMs ? { connectionsCheckingInterval: checkIntervalMs } : {}, handle);
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  server.requestTimeout = 0;
  server.headersTimeout = headersTimeoutMs;
  return server;
}

/**
 * Stops the server once its connections end: an idle one at once, and one whose response is still going about a second
 * after that response ends (Node’s keep-alive buffer), not KEEP_ALIVE_MS later.
 * @param {import('node:http').Server} server @returns {Promise<void>}
 */
export function closeServer(server) {
  server.keepAliveTimeout = 1;
  return new Promise((ok) => server.close(() => ok()));
}
