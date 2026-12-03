// The host closes a Codex app-server that lingers after its turn completed (#2081): the daemon, for real, with
// runner.mjs on a stand-in harness that prints turn/completed, ignores SIGINT and keeps running. Split from
// remote-daemon.test.mjs, which holds the daemon's other real-process tests.

import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import { gone, HARNESS, makeHost, NO_UNIX, read, realDaemon, TURN, until } from './host.mjs';

test('Codex completion closes a lingering app-server on the host, then the next turn opens', { skip: NO_UNIX }, async () => {
  const h = makeHost();
  const d = realDaemon(h, { stopGraceMs: 300 });
  try {
    await d.daemon.start();
    const c = d.connect();
    await c.msgs.next('welcome', 5000);
    const completed = JSON.stringify({ method: 'turn/completed', params: { turn: { id: 'u1', status: 'completed' } } });
    c.send('start', {
      turn: TURN,
      harness: 'codex',
      folder: h.work,
      argv: [HARNESS, `out:${completed}`, 'ignore-sigint', 'sleep:30000'],
      env: {},
      stdin: 'held',
      files: [],
    });
    await c.msgs.next('started', 10_000);
    const runner = JSON.parse(read(h.p.turn(TURN, 'runner.json')));
    await until(() => gone(runner.pid), 'the completed fake app-server process tree to be gone', 10_000);
    const first = await until(() => {
      try {
        return JSON.parse(read(h.p.turn(TURN, 'exit.json')));
      } catch {
        return null;
      }
    }, 'the completed fake app-server exit record');
    assert.equal(first.signal, 'SIGKILL', 'the fake app-server lingered after completion, so the host ended its real process group');

    c.send('start', {
      turn: 't2',
      harness: 'codex',
      folder: h.work,
      argv: [HARNESS, 'out:next', 'sleep:20'],
      env: {},
      stdin: 'held',
      files: [],
    });
    await c.msgs.next('started', 10_000);
    c.send('read', { turn: 't2', from: 0 });
    assert.equal((await c.msgs.next('line', 10_000)).text, 'next', 'the next turn opened after the completed process was gone');
    await c.msgs.next('ended', 10_000);
  } finally {
    d.close();
    rmSync(h.home, { recursive: true, force: true });
  }
});
