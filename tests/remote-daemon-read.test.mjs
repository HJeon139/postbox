// The daemon’s read errors and a held turn whose logs went away while disconnected (#2811).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { attachRemote } from '../server/remote/process.mjs';
import { createMessageReader, encode, TURN_FILES, validateMessage } from '../shared/remote-protocol.mjs';
import { RECORDED } from './codex-remote-fixture.mjs';
import { hello, makeTurn, setup, startMsg } from './remote-daemon-setup.mjs';
import { watch } from './remote-process-fixtures.mjs';

const turn = 't1';
const exit = { code: 0, signal: null, at: 5 };

test('#2811: only a read error for a turn on the Postbox channel may name its log', () => {
  const error = { type: 'error', re: 'read', turn, code: 'bad-offset', message: 'Past the end.' };
  const valid = (extra) => validateMessage('daemon-to-postbox', { ...error, ...extra }).ok;
  assert.ok(valid({}), 'an older daemon names neither log');
  assert.ok(valid({ log: 'in' }));
  assert.ok(valid({ log: 'out' }));
  assert.ok(!valid({ log: 'err' }));
  assert.ok(!valid({ log: null }));
  assert.ok(!valid({ log: 'in', re: 'ack' }));
  assert.ok(!valid({ log: 'in', turn: undefined }));
  assert.ok(!validateMessage('daemon-to-shim', { ...error, log: 'in' }).ok);
});

test('#2811: only reads name a log when refused before the welcome', async (t) => {
  const s = setup();
  t.after(s.done);
  const c = s.connect();
  c.send('ack', { turn, upTo: 0 });
  const ack = await c.msgs.next('error');
  assert.equal(ack.re, 'ack');
  assert.ok(!Object.hasOwn(ack, 'log'));
  for (const log of ['in', 'out']) {
    c.send('read', { turn, from: 0, ...(log === 'in' ? { log } : {}) });
    const e = await c.msgs.next('error');
    assert.deepEqual([e.code, e.re, e.turn, e.log], ['not-ready', 'read', turn, log]);
  }
});

test('#2811: a read refused during removal names its input log', async (t) => {
  const s = setup();
  t.after(s.done);
  const first = await hello(s);
  const checking = Promise.withResolvers();
  const problem = Promise.withResolvers();
  t.after(() => problem.resolve('Removal canceled.'));
  s.daemon.cleanup.rootProblem = () => {
    checking.resolve();
    return problem.promise;
  };
  first.send('remove');
  await checking.promise;
  const c = await hello(s, { takeover: true });
  c.send('read', { turn, from: 0, log: 'in' });
  const e = await c.msgs.next('error');
  assert.deepEqual([e.code, e.re, e.turn, e.log], ['internal', 'read', turn, 'in']);
});

for (const log of ['in', 'out']) {
  test(`#2811: a refused ${log} read names its log, including the default`, async (t) => {
    const s = setup();
    t.after(s.done);
    makeTurn(s.p, turn, { out: 'abc\n', exit });
    writeFileSync(s.p.turn(turn, TURN_FILES.in), 'abc\n');
    const c = await hello(s);
    const which = log === 'in' ? { log } : {};
    for (const [id, code] of [
      [turn, 'bad-offset'],
      ['absent', 'no-turn'],
    ]) {
      c.send('read', { turn: id, from: 1, ...which });
      const e = await c.msgs.next('error');
      assert.deepEqual([e.re, e.turn, e.code, e.log], ['read', id, code, log]);
    }
  });
}

for (const from of [0, 1]) {
  test(`#2811: an input read failure from ${from} is internal, never a missing line`, async (t) => {
    const s = setup();
    t.after(s.done);
    makeTurn(s.p, turn, { out: 'abc\n', exit });
    mkdirSync(s.p.turn(turn, TURN_FILES.in));
    const c = await hello(s);
    c.send('read', { turn, from, log: 'in' });
    const e = await c.msgs.next('error');
    assert.deepEqual([e.re, e.turn, e.code, e.log], ['read', turn, 'internal', 'in']);
  });
}

test('#2811: a missing input log without cleanup still refuses a nonzero offset', async (t) => {
  const s = setup();
  t.after(s.done);
  makeTurn(s.p, turn, { out: 'abc\n', exit });
  const c = await hello(s);
  c.send('read', { turn, from: 1, log: 'in' });
  c.send('read', { turn: 'absent', from: 0 });
  const e = await c.msgs.next('error');
  assert.deepEqual([e.turn, e.code, e.log], [turn, 'bad-offset', 'in']);
});

async function checkCaughtUp(c, inputBytes, outputBytes) {
  const caught = await c.msgs.next('caught-up');
  const other = await c.msgs.next('caught-up');
  assert.deepEqual(Object.fromEntries([caught, other].map((m) => [m.log, m.size])), { in: inputBytes, out: outputBytes });
}

test('#2811: a completed held turn reconnects after cleanup with no line to look for', async (t) => {
  const s = setup();
  t.after(s.done);
  let c = await hello(s);
  c.send('start', startMsg(turn, { harness: 'codex', stdin: 'held', files: [] }));
  await c.msgs.next('started');
  const input = '{"id":1,"method":"initialize"}\n';
  const out = `${RECORDED[0]}\n`;
  writeFileSync(s.p.turn(turn, TURN_FILES.in), input);
  writeFileSync(s.p.turn(turn, TURN_FILES.out), out);
  const connection = Object.assign(new EventEmitter(), { send: (m) => c.input.write(encode(m)) });
  const reader = createMessageReader('daemon-to-postbox', {
    onMessage: (m) => connection.emit('message', m),
    onError: (e) => assert.fail(e.message),
  });
  c.output.on('data', (bytes) => reader.push(bytes));
  const child = attachRemote(connection, { turn, stdin: 'held' });
  const w = watch(child);
  const errors = [];
  child.on('error', (e) => errors.push(e.code));
  const lines = [];
  child.on('stdin-line', (m) => lines.push(m.text));
  await checkCaughtUp(c, input.length, Buffer.byteLength(out));
  assert.equal(child.inNext, input.length);
  assert.equal(child.next, Buffer.byteLength(out));
  assert.equal(child.inFlight, null);
  child.ack();
  // A later request on this channel waits for the ack to reach disk.
  c.send('read', { turn, from: child.inNext, log: 'in' });
  await c.msgs.next('caught-up');
  assert.equal(await s.daemon.cleanup.readAck(turn), child.next);
  c.input.end();
  await c.msgs.ended;
  writeFileSync(s.p.turn(turn, TURN_FILES.exit), JSON.stringify(exit));
  s.alive.delete(turn);
  await s.daemon.cleanup.turnEnded(turn);
  assert.equal(await s.daemon.cleanup.deletedSize(turn), Buffer.byteLength(out));
  assert.equal(existsSync(s.p.turn(turn, TURN_FILES.in)), false);

  c = await hello(s);
  c.output.on('data', (bytes) => reader.push(bytes));
  connection.emit('connected');
  await w.close;
  assert.deepEqual(errors, []);
  assert.deepEqual(await w.exit, { code: 0, signal: null });
  await checkCaughtUp(c, input.length, Buffer.byteLength(out));
  assert.deepEqual(lines, [input.trim()]);
  assert.deepEqual(w.out, [out.trim()]);
  assert.equal(w.err, '');
  assert.deepEqual(s.writes, []);
});

test('#2811: cleanup never excuses a nonzero output offset other than the acknowledged end', async (t) => {
  const s = setup();
  t.after(s.done);
  makeTurn(s.p, turn, { out: 'a\nb\n', exit });
  await s.daemon.cleanup.ack(turn, 4);
  assert.equal(await s.daemon.cleanup.deletedSize(turn), 4);
  const c = await hello(s);
  for (const from of [2, 5]) {
    c.send('read', { turn, from });
    const e = await c.msgs.next('error');
    assert.equal(e.code, 'bad-offset');
  }
  assert.ok(!c.msgs.messages.some((m) => m.type === 'ended'));
});

test('#2811: cleanup’s output size doesn’t validate a bad offset in a remaining input log', async (t) => {
  const s = setup();
  t.after(s.done);
  makeTurn(s.p, turn, { out: 'a\n', exit });
  await s.daemon.cleanup.ack(turn, 2);
  assert.equal(await s.daemon.cleanup.deletedSize(turn), 2);
  writeFileSync(s.p.turn(turn, TURN_FILES.in), 'abc\n');
  const c = await hello(s);
  c.send('read', { turn, from: 2, log: 'in' });
  // The next request’s refusal comes after the daemon decides the read.
  c.send('read', { turn: 'absent', from: 0 });
  const e = await c.msgs.next('error');
  assert.deepEqual([e.turn, e.code], [turn, 'bad-offset']);
});
