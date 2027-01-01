// The turn a read’s ask starts, while its session can’t start one (#2581, server/review-picture-asks.mjs): paused by its
// run clock, out of quota, failed and waiting for the person, past FOLLOW_UPS.perHour; and an ask is saved before the
// read’s answer promises that turn.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { checks, FOLLOW_UPS, hostRead, names, open, promised, reads, replies, roomOf, turnsUpTo } from './review-pictures-asks-room.mjs';

test('a reader paused by its run clock keeps the ask’s turn waiting, says so, and gets it once the clock lets it', async () => {
  const f = await roomOf(undefined);
  const before = f.turnsOf('alpha').length;
  const text = await f.during('alpha', async (/** @type {any} */ c) => {
    f.rt.delivery.clockHeld = (/** @type {string} */ id) => id === f.sa.id;
    const t = await hostRead(f);
    replies(f, 1);
    c.text('Read it.');
    return t;
  });
  await turnsUpTo(f, before + 2);
  assert.match(
    text,
    /Postbox asked for these for your next turn, which can’t start yet \(its run clock holds it\); its message carries them once it does: chart\.png/,
  );
  assert.equal(f.turnsOf('alpha').length, before + 1, 'no turn starts while it’s held');
  assert.deepEqual(checks(f), ['waiting']);
  f.rt.delivery.clockHeld = null;
  f.rt.delivery.wake(f.sa.id);
  await turnsUpTo(f, before + 2);
  assert.deepEqual(f.turnsOf('alpha').slice(before).map(names), [[], ['chart.png']]);
  assert.deepEqual(open(f), []);
});

test(`a session’s reads start at most FOLLOW_UPS.perHour (${FOLLOW_UPS.perHour}) turns in an hour, whichever reviews they read`, async () => {
  const f = await roomOf(undefined);
  const lately = Array.from({ length: FOLLOW_UPS.perHour }, (_, i) => Date.now() - 1000 * (i + 1));
  arrange.setSession(f.rt, f.sa.id, { pictureWakes: lately });
  const past = await reads(f, 1, 0);
  assert.match(past.texts[0], new RegExp(`Postbox starts no turn for these, as it started ${FOLLOW_UPS.perHour} for your reads in the last hour`));
  assert.deepEqual(past.turns, [[]]);
  assert.deepEqual(open(f), ['chart.png']);
});

for (const [label, failure, back] of /** @type {const} */ ([
  [
    'ran out of quota',
    () => Object.assign(new Error('You’ve hit your limit.'), { quota: { until: Date.now() + 3_600_000 } }),
    (/** @type {any} */ f) => arrange.setSession(f.rt, f.sa.id, { quota: { until: Date.now() - 1 } }),
  ],
  ['failed, and waits for the person', () => new Error('The CLI could not start.'), () => {}],
]))
  test(`a reader whose reading turn ${label} keeps the ask, starts no turn for it, and the person’s next message carries the pictures`, async () => {
    const f = await roomOf(undefined);
    const before = f.turnsOf('alpha').length;
    await assert.rejects(
      f.during('alpha', async () => {
        assert.match(await hostRead(f), promised);
        throw failure();
      }),
    );
    await turnsUpTo(f, before + 2);
    assert.equal(f.turnsOf('alpha').length, before + 1, 'a check starts no turn of an agent that can’t start one');
    assert.deepEqual(checks(f), ['waiting']);
    assert.deepEqual(open(f), ['chart.png']);
    back(f);
    const next = await f.during('alpha', async (/** @type {any} */ c) => {
      c.text('Back.');
      return names(f.turnsOf('alpha').at(-1));
    });
    assert.deepEqual(next, ['chart.png'], 'the person’s message, and the check with it, carry them');
    assert.deepEqual(open(f), []);
  });

test('a read that asks for pictures is saved before its answer promises a turn, and says so if it can’t be', async () => {
  const f = await roomOf(undefined);
  const flush = f.rt.store.flush.bind(f.rt.store);
  let flushed = 0;
  f.rt.store.flush = () => {
    flushed++;
    return flush();
  };
  await f.during('alpha', async (/** @type {any} */ c) => {
    const wire = /** @type {any[]} */ ([]);
    const at = flushed;
    assert.match(await hostRead(f, f.sa, { wire }), promised);
    assert.ok(flushed > at, 'the ask was flushed before the reply went');
    // A store that can’t sync: the read still gives the draft, and says its promise may not hold.
    f.rt.store.flush = () => Promise.reject(new Error('The disk is full.'));
    const lost = await hostRead(f);
    assert.match(lost, /Postbox already asked for these/);
    // Why it failed stays in Postbox’s log: a store’s error can name this computer’s paths.
    assert.match(lost, /Postbox couldn’t save what this read asked for, so read it again in a later turn/);
    assert.doesNotMatch(lost, /The disk is full/);
    f.rt.store.flush = flush;
    replies(f, 1);
    c.text('Read it.');
  });
  await turnsUpTo(f, f.turnsOf('alpha').length + 1);
});
