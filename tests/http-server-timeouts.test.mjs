// #2022: how long a request may take is Postbox’s decision, held here. The owner chose on 28 November 2026 to keep
// Node’s 300 s: it bounds a slow client (slowloris), and Node can’t lift it for one route, so an upload that takes
// longer is cut off with a 408, which the page explains (tests/browser/attachments-large.spec.mjs). A change to it is a
// security-boundary change, and this test fails until it’s made on purpose.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { httpServer, KEEP_ALIVE_MS, REQUEST_TIMEOUT_MS } from '../server/http-server.mjs';

test('#2022 Postbox’s server allows a request 300 s to arrive and keeps Node’s 60 s for its headers', () => {
  const server = httpServer(() => {});
  assert.equal(REQUEST_TIMEOUT_MS, 300_000, 'the owner’s choice: keep 300 s');
  assert.equal(server.requestTimeout, REQUEST_TIMEOUT_MS);
  assert.equal(server.headersTimeout, 60_000, 'headers still have 60 s, as Node sets them');
  assert.equal(server.keepAliveTimeout, KEEP_ALIVE_MS);
});
