// The wait the live-process tests share (tests/live-process-room.mjs) is ended by real time, not by a count of polls: 400
// polls of 5 ms ran out at 2.13 s on a loaded CI runner while a recorded turn still played (#1975’s “never took” test).
// A step that takes 2.5 s, as one did there, still passes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { until } from './live-process-room.mjs';

test('a step that takes longer than two seconds is still waited for', { timeout: 15_000 }, async () => {
  const ready = performance.now() + 2500;
  await until(() => performance.now() >= ready, 'a slow step');
  assert.ok(performance.now() >= ready);
});
