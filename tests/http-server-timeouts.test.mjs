// #2022: how long a request may take is Postbox’s decision, held here. The owner chose on 29 November 2026 to lift
// Node’s 300 s whole-request limit, which capped an upload by link speed and didn’t stop a slow client, and to bound
// each part instead: the headers here, a JSON body and an upload’s progress where they’re read. The behavior is shown
// on a real socket in tests/process/request-deadlines.test.mjs. A change to these is a security-boundary change.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HEADERS_TIMEOUT_MS, httpServer, KEEP_ALIVE_MS } from '../server/http-server.mjs';
import { BODY_MS } from '../server/request-body.mjs';
import { UPLOAD_PROGRESS } from '../server/upload.mjs';

test('#2022 Postbox’s server sets no whole-request limit, keeps 60 s for headers, and bounds each body', () => {
  const server = httpServer(() => {});
  assert.equal(server.requestTimeout, 0, 'no whole-request limit');
  assert.equal(HEADERS_TIMEOUT_MS, 60_000);
  assert.equal(server.headersTimeout, HEADERS_TIMEOUT_MS, 'headers still have 60 s');
  assert.equal(server.keepAliveTimeout, KEEP_ALIVE_MS);
  assert.equal(BODY_MS, 60_000, 'a JSON body has 60 s');
  assert.deepEqual(UPLOAD_PROGRESS, { ms: 30_000, minBytes: 64 * 1024 }, 'an upload moves on by 64 KB every 30 s');
});
