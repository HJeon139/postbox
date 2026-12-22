// A host call’s pictures and its text (#2581, round 6’s review): only a call whose answer can carry pictures waits for
// the driving Postbox’s features, and an answer given again without its pictures keeps the review’s own text as it was.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FEATURES_WAIT_MS } from '../server/remote/host/broker-pictures.mjs';
import { picturesFollowLine } from '../shared/remote-protocol-parts.mjs';
import { png } from './png.mjs';
import { connectShim, makeBroker, makeHome, until } from './remote-broker-fixtures.mjs';

test('a text-only call from a shim that takes pictures goes again at once, without waiting for the features', async () => {
  const h = makeHome();
  try {
    h.turn('t1');
    let known = /** @type {boolean | undefined} */ (true);
    /** @type {{ fn: () => void, ms: number }[]} */
    const timers = [];
    const k = makeBroker(h, {
      driverImages: () => known,
      timers: {
        setTimeout: (/** @type {any} */ fn, /** @type {number} */ ms) => {
          timers.push({ fn, ms });
          return timers.at(-1);
        },
        clearTimeout: () => {},
      },
    });
    const s = connectShim(k.b, 't1');
    await s.next('welcome');
    s.send('features', { images: true });
    s.send('call', { id: 'plain', name: 'read_conversation', args: {} });
    await until(() => k.sent.length, 'the call');
    known = undefined;
    const hello = await k.hello();
    assert.ok(hello.some((/** @type {any} */ m) => m.type === 'tool') || k.sent.length === 2, 'sent again with the hello, not held');
    assert.equal(timers.filter((t) => t.ms === FEATURES_WAIT_MS).length, 0, 'no wait for the features');
    await k.post('reply', { turn: 't1', id: 'plain', ok: true, text: 'Unchanged conversation text.' });
    assert.equal((await s.next('result')).text, 'Unchanged conversation text.');
  } finally {
    await h.done();
  }
});

test('an answer given again without its pictures replaces Postbox’s line, not one the review quotes', async () => {
  const h = makeHome();
  try {
    h.turn('t1');
    const k = makeBroker(h, { driverImages: () => true });
    const s = connectShim(k.b, 't1');
    await s.next('welcome');
    s.send('features', { images: true });
    s.send('call', { id: 'c1', name: 'read_message', args: { id: 'viz' } });
    await until(() => k.sent.length, 'tool');
    s.close();
    const quoted = picturesFollowLine(4, ['sample.png']);
    const generated = picturesFollowLine(1, ['chart.png']);
    const text = ['A review documenting tool output.', '', quoted, '', 'End of review.', '', generated].join('\n');
    await k.post('reply', {
      turn: 't1',
      id: 'c1',
      ok: true,
      text,
      images: [{ name: 'chart.png', mimeType: 'image/png', data: png(40, 30).toString('base64') }],
    });
    const replay = connectShim(k.b, 't1');
    await replay.next('welcome');
    replay.send('features', { images: true });
    const result = await replay.call('c1', 'read_message', { id: 'viz' });
    assert.equal(result.images, undefined);
    assert.equal(result.text.includes(quoted), true, 'the review’s own text stays');
    assert.equal(result.text.includes(generated), false, 'no line says they follow');
    assert.match(result.text, /given again without its pictures \(chart\.png\)/);
  } finally {
    await h.done();
  }
});
