// What the server’s lag log catches and leaves out (#821, server/lag-log.mjs), beside lag-log.test.mjs.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createLagLog } from '../server/lag-log.mjs';
import { tempDir } from './temp-dirs.mjs';

const readJsonl = (/** @type {string} */ file) =>
  readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));

test('#821 a stall that starts right after a check is recorded, with the real monitor', async () => {
  const dir = tempDir('pb-lag-after-check-');
  const lag = createLagLog({ dataDir: dir, tickMs: 0, thresholdMs: 100, log: () => {} });
  const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
  await wait(100);
  for (let i = 0; i < 6; i++) {
    lag.checkStall();
    for (const until = performance.now() + 250; performance.now() < until; ); // the stall
    await wait(60);
    lag.checkStall();
    await wait(60);
  }
  await lag.stop();
  const stalls = readJsonl(lag.file).filter((x) => x.kind === 'stall');
  assert.ok(stalls.length >= 6, `${stalls.length} of 6 recorded`);
});

test('#821 a path no pattern knows is logged as /other, and an agent’s tool call, which may wait for an answer, isn’t logged', async () => {
  const dir = tempDir('pb-lag-routes-');
  let clock = 0;
  const monitor = { max: 0, enable() {}, disable() {}, reset() {} };
  const lag = createLagLog({ dataDir: dir, now: () => clock, tickMs: 0, monitor, log: () => {} });
  for (const url of ['/a/private/plan.txt?q=mine', '/mcp?session=se_1&turn=t', '/api/state']) {
    const res = Object.assign(new EventEmitter(), { statusCode: 200, write: () => true, end: () => {} });
    await lag.trackRequest({ url, method: 'POST', headers: {} }, res, async () => {
      clock += 900;
      res.emit('finish');
    });
  }
  await lag.stop();
  assert.deepEqual(
    readJsonl(lag.file).map((x) => x.route),
    ['/other', '/api/state'],
  );
  assert.ok(!readFileSync(lag.file, 'utf8').includes('plan'));
});
