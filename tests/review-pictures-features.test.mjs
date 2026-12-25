// A call that may carry a review’s pictures waits for the driving Postbox’s `features` (#2581, broker-pictures.mjs,
// sendTool): Postbox sends them after its welcome, so after the hello that sends every waiting call again, and a call
// sent before them would go without `images`, its answer without its pictures. An older Postbox, which sends none, is
// known by its first other message (daemon-hello.mjs, featuresKnown) or a short wait, and gets the call as before.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectShim, makeBroker, makeHome, until } from './remote-broker-fixtures.mjs';

// Imported where they’re used, so the first spec runs, and fails, on a head without them.
const { featuresKnown } = /** @type {any} */ (await import('../server/remote/host/daemon-hello.mjs'));
const { FEATURES_WAIT_MS } = /** @type {any} */ (await import('../server/remote/host/broker-pictures.mjs').catch(() => ({})));

/** Timers a spec fires itself. */
function heldTimers() {
  /** @type {{ fn: () => void, ms: number, cleared: boolean }[]} */
  const queue = [];
  return {
    queue,
    setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      const t = { fn, ms, cleared: false };
      queue.push(t);
      return t;
    },
    clearTimeout: (/** @type {any} */ t) => {
      if (t) t.cleared = true;
    },
  };
}

/** A broker whose Postbox takes pictures, with a shim that does, and its read sent once before the link dropped. */
async function readPending(/** @type {any} */ h, /** @type {any} */ o = {}) {
  h.turn('t1');
  const state = { known: true, images: true };
  const k = makeBroker(h, { driverImages: () => (state.known ? state.images : undefined), ...o });
  const s = connectShim(k.b, 't1');
  await s.next('welcome');
  s.send('features', { images: true });
  s.send('call', { id: 'c1', name: 'read_message', args: { id: 'viz' } });
  await until(() => k.sent.length, 'the first call');
  assert.equal(k.sent[0].images, true);
  // The same Postbox says hello again on a new connection: its features aren’t known until its next message.
  state.known = false;
  state.images = false;
  return { k, s, state };
}

test('a hello’s resend holds a read that may carry pictures until Postbox’s features, then sends it with images', async () => {
  const h = makeHome();
  try {
    const { k, state } = await readPending(h);
    const resent = (await k.hello()).filter((m) => m.type === 'tool');
    assert.deepEqual(resent, [], 'not sent without images before the features');
    state.known = true;
    state.images = true;
    k.b.features();
    assert.equal(k.sent.length, 2);
    assert.equal(k.sent[1].id, 'c1');
    assert.equal(k.sent[1].images, true);
    k.b.features();
    assert.equal(k.sent.length, 2, 'sent once');
  } finally {
    await h.done();
  }
});

test('an older Postbox, which sends no features, gets the held read without images, at its first message or after a wait', async () => {
  const h = makeHome();
  try {
    const timers = heldTimers();
    const { k, state } = await readPending(h, { timers });
    await k.hello();
    const wait = timers.queue.find((t) => t.ms === FEATURES_WAIT_MS && !t.cleared);
    assert.ok(wait, 'a wait is armed while a call is held');
    assert.equal(k.sent.length, 1);
    wait.fn();
    assert.equal(k.sent.length, 2);
    assert.equal(k.sent[1].images, undefined, 'the call as an older Postbox takes it');
    assert.equal(state.images, false);
  } finally {
    await h.done();
  }
});

test('the driver’s first message after its hello makes its features known: features says what it takes, any other that it’s older', () => {
  let flushed = 0;
  const brk = { features: () => flushed++ };
  /** @type {any} */
  const c = { closed: false };
  const d = /** @type {any} */ ({ driver: c, brk });
  featuresKnown(d, c, { type: 'features', images: true });
  assert.deepEqual([c.featuresKnown, c.images, flushed], [true, true, 1]);
  featuresKnown(d, c, { type: 'snapshot' });
  assert.equal(flushed, 1, 'once a connection');
  /** @type {any} */
  const old = { closed: false };
  featuresKnown(/** @type {any} */ ({ driver: old, brk }), old, { type: 'snapshot' });
  assert.deepEqual([old.featuresKnown, old.images, flushed], [true, undefined, 2]);
  /** @type {any} */
  const other = { closed: false };
  featuresKnown(d, other, { type: 'features', images: true });
  assert.equal(other.featuresKnown, undefined, 'only the driver’s');
});

test('the daemon makes a driver’s features known at its first message after the welcome, whatever it is', async () => {
  const { setup, hello, waitFor } = await import('./remote-daemon-setup.mjs');
  for (const [first, body] of /** @type {const} */ ([
    ['features', { images: true }],
    ['reply', { turn: 't1', id: 'c1', ok: true, text: 'An older Postbox’s reply.' }],
  ])) {
    /** @type {string[]} */
    const heard = [];
    const s = setup({
      broker: {
        hello: async () => {
          heard.push('hello');
        },
        features: () => {
          heard.push('features');
        },
        message: async (/** @type {any} */ m) => {
          heard.push(m.type);
          return true;
        },
      },
    });
    try {
      const c = await hello(s);
      assert.deepEqual(heard, ['hello'], 'not known at the welcome');
      c.send(first, body);
      await waitFor(() => heard.includes('features'));
      assert.equal(heard.indexOf('features'), 1, `${first}: known before the message is handled`);
    } finally {
      await s.done();
    }
  }
});
