// #1975, slice 2, part 2b-i: guards on writing a message into a live Claude Code process that no test held, found in
// the integrator’s review of #2172. Each test fails with its guard removed. The adapter’s own refusals are asked
// directly, as enters() asks them, since the runtime’s checks before them would answer first through the turn path.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { mock, test } from 'node:test';
import { holdStdin, REPORT_GRACE_MS } from '../server/adapters/claude-stdin.mjs';
import { enters } from '../server/live-admit.mjs';
import { adapterContext } from '../server/turn-context.mjs';
import { newTurn } from '../server/turn-new.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { idleProcess, lines, RECORDING } from './live-admission-room.mjs';
import { room, sleep, until } from './live-process-room.mjs';

const MINUTE = 60_000;
const PLAIN = { kind: 'user', text: 'And then this.' };

/** What the adapter answers for `message` now, asked as enters() asks it, without the runtime’s checks. @param {any} r */
function admits(r, message = PLAIN) {
  const execution = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
  const se = r.rt.s.sessions[r.se.id];
  const probe = newTurn(se, message, r.rt.persona(se.personaId), { where: se.threadId, slash: false, summarizeTo: null, asked: null });
  probe.token = execution.token;
  probe.allowOnce = [];
  const ctx = adapterContext(r.rt, se, probe);
  ctx.readFiles = [];
  return execution.control.admit(se, message, ctx) !== null;
}

test('#1975 the adapter admits a plain message into the idle process (the case each guard below turns away)', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  assert.equal(admits(r), true);
  r.go();
});

test('#1975 the adapter refuses a second message while one written is still waiting for its turn', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'First.' });
  await until(() => lines(r.spawned[0]).length === 2, 'the first was written in');
  assert.equal(admits(r), false);
  r.go();
});

test('#1975 the adapter refuses a message while a turn the CLI started itself runs', { timeout: 15_000 }, async () => {
  let go = () => {};
  const resume = new Promise((done) => {
    go = () => done(undefined);
  });
  // The recording’s init at 13 opens a turn of the CLI’s own when nothing was written; held there, it runs.
  const r = room([RECORDING, 'block'], { pauseAfter: 13, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.spawned[0]?.paused && r.rt.turns.has(r.se.id), 'a turn of the CLI’s own runs');
  assert.equal(admits(r), false);
  // And the runtime’s own check, whatever the adapter would say: a turn runs, so nothing enters.
  const execution = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
  execution.control.admit = () => () => Promise.resolve({});
  assert.equal(enters(r.rt, r.rt.s.sessions[r.se.id], execution, PLAIN, { summarizeTo: null }), false);
  go();
});

test('#1975 the adapter refuses a message once the process’s stdin has closed', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  r.children[0].stdin.end();
  await sleep(5);
  assert.equal(admits(r), false);
  r.go();
});

test('#2790 a process that dies as a message’s turn begins never takes it: the message starts a process of its own', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  const [child] = r.children;
  const begin = r.rt.running.begin.bind(r.rt.running);
  // After the check, before the write, as while a review’s pictures are read. Node destroys a dead process’s stdin, and
  // doesn’t end it.
  r.rt.running.begin = (/** @type {any} */ turn) => {
    r.rt.running.begin = begin;
    begin(turn);
    queueMicrotask(() => {
      child.ended = true;
      child.stdin.destroy();
      child.emit('exit', 1, null);
      child.emit('close', 1, null);
    });
  };
  r.rt.sendMessage(r.t.id, { text: '@coder and then this' });
  await until(() => r.spawned.length === 2, 'it started a process of its own');
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing was written to the dead one');
  assert.match(lines(r.spawned[1])[0], /and then this/);
});

test('#1975 a summary’s turn and a host turn’s attach don’t enter: the CLI runs each as a process of its own', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  const execution = r.rt.running.executionOf(r.se.id);
  const se = r.rt.s.sessions[r.se.id];
  assert.equal(enters(r.rt, se, execution, PLAIN, { summarizeTo: null }), true, 'a plain one does');
  assert.equal(enters(r.rt, se, execution, PLAIN, { summarizeTo: r.t.id }), false, 'a summary’s');
  assert.equal(enters(r.rt, se, execution, { ...PLAIN, attach: 'ht_1' }, { summarizeTo: null }), false, 'an attach');
  r.go();
});

/** The stdin rule with the CLI’s default ceiling, counting the times it ended the process. */
function held() {
  const stdin = new PassThrough();
  stdin.resume();
  const ends = { n: 0 };
  const read = holdStdin(stdin, 'Go', undefined, { ceiling: 10 * MINUTE, end: () => ends.n++ });
  return { stdin, read, ends };
}

/** @param {() => void} fn */
function onFakeClock(fn) {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    fn();
  } finally {
    mock.timers.reset();
  }
}

/** A recording up to its first result. @param {string} name */
const untilFirstResult = (name) => {
  const events = fixture(name);
  return events.slice(0, events.findIndex((e) => e.type === 'result') + 1);
};

test('#1975 a message written in stops the limit’s count: the CLI works on it, so the process isn’t idle', () =>
  onFakeClock(() => {
    const { read, ends } = held();
    for (const e of untilFirstResult('monitor')) read(e); // a Monitor, which the limit ends at 10 minutes
    read.wrote();
    mock.timers.tick(10 * MINUTE);
    assert.equal(ends.n, 0);
  }));

test('#1975 a message written in stops the report grace: stdin stays open for the message’s turn', () =>
  onFakeClock(() => {
    const events = readFileSync(new URL('fixtures/claude-code/background-stopped.jsonl', import.meta.url), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    const { stdin, read } = held();
    for (const e of events) read(e); // its result waits for a report owed, under the grace
    read.wrote();
    mock.timers.tick(REPORT_GRACE_MS);
    assert.equal(stdin.writableEnded, false);
  }));
