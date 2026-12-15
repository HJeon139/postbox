// On a host, a Codex subagent’s end isn’t its agent’s (#2301): the daemon’s broker (server/remote/host/broker.mjs) closes
// the app-server when the turn completes, and its log holds the subagents’ ends too. Driven as remote-broker-codex is.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { test } from 'node:test';
import { TURN_FILES } from '../shared/remote-protocol.mjs';
import { fakeClock, makeBroker, makeHome } from './remote-broker-fixtures.mjs';

test('#2301: a Codex subagent’s turn/completed leaves the app-server running, and its agent’s closes it', async () => {
  const h = makeHome();
  const clock = fakeClock();
  try {
    h.turn('cx', { harness: 'codex', stdin: 'held' });
    /** @type {string[]} */
    const completed = [];
    const k = makeBroker(h, { now: clock.now, timers: clock.timers, codexPollMs: 1000, codexCompleted: (/** @type {string} */ turn) => completed.push(turn) });
    const ended = (/** @type {string} */ id) =>
      `${JSON.stringify({ method: 'turn/completed', params: { turn: { id, rootTurnId: 'u1', status: 'completed' } } })}\n`;
    const out = h.p.turn('cx', TURN_FILES.out);
    writeFileSync(out, `{"method":"turn/started","params":{"turn":{"id":"u1","rootTurnId":"u1"}}}\n${ended('u2')}`);
    await k.b.started('cx');
    await clock.tick(1000);
    assert.deepEqual(completed, []);
    await appendFile(out, ended('u1'));
    await clock.tick(1000);
    assert.deepEqual(completed, ['cx']);
  } finally {
    await h.done();
  }
});
