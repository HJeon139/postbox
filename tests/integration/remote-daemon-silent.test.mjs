// A harness that ends before printing anything (#1217), through the real daemon and runner: the host keeps what it
// wrote to stderr, which nothing else does, since no ack covers err.log.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HARNESS, makeHost, NO_UNIX, read, realDaemon, TURN, until } from './host.mjs';

test('a harness that exits 0 before printing anything keeps its err.log, even once the turn is acked', { skip: NO_UNIX }, async () => {
  const h = makeHost();
  const d = realDaemon(h);
  try {
    await d.daemon.start();
    const c = d.connect();
    await c.msgs.next('welcome', 5000);
    const argv = [HARNESS, 'err:no input to resume', 'exit:0'];
    c.send('start', { turn: TURN, harness: 'claude-code', folder: h.work, argv, env: {}, stdin: 'none', files: [] });
    await c.msgs.next('started', 10_000);
    c.send('read', { turn: TURN, from: 0 });
    const ended = await c.msgs.next('ended', 10_000);
    assert.deepEqual([ended.exit.code, ended.size], [0, 0]);
    // .ack is written by the same cleanup that drops the acked logs.
    await until(() => read(h.p.turn(TURN, '.ack')) !== null, 'the cleanup after the turn ended');
    await until(() => read(h.p.turn(TURN, 'start.json')) !== null && read(h.p.turn(TURN, 'out.jsonl')) === null, 'out.jsonl to go');
    assert.equal(read(h.p.turn(TURN, 'err.log')), 'no input to resume\n', 'what the harness said before it ended is still on the host');
  } finally {
    d.close();
  }
});
