// The daemon’s read errors (#2811).
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { TURN_FILES, validateMessage } from '../shared/remote-protocol.mjs';
import { hello, makeTurn, setup } from './remote-daemon-setup.mjs';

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
