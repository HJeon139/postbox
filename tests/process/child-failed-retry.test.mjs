// A temporary agent whose failed reply Postbox couldn’t send again closes, and its parent hears why, without the person’s
// blocking alert (#2556): nothing in it is theirs to do. Before, the alert came first, then the child closed and its parent
// was told. One that stays, or an agent with no parent, still alerts the person, once.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withQuota, withTransient } from '../../server/harness-failure.mjs';
import { asked } from './child-asked.mjs';
import { childSession, sessionOf, setup, sleep, until, waits } from './child-room.mjs';

/** The blocking notices of a failed reply the person was given, in `r`’s store. @param {any} r */
function alertsOf(r) {
  /** @type {string[]} */
  const alerts = [];
  r.store.subscribe((/** @type {any} */ ev) => ev.type === 'notify' && / reply failed$/.test(ev.data.title) && alerts.push(ev.data.title));
  return alerts;
}

/** Its provider failed, with one wait to try again; `fire` ends the wait, and the retry is refused. @param {any} r */
function refusedRetry(r) {
  const p = { fire: () => {} };
  Object.assign(r.rt.config, { transientRetryMs: [60_000], retryAfter: (/** @type {number} */ _wait, /** @type {() => void} */ f) => void (p.fire = f) });
  return {
    fire() {
      r.rt.turnService.retry = async () => {
        throw new Error('The run clock is paused.');
      };
      p.fire();
    },
  };
}

test('#2556 one whose provider’s retry Postbox couldn’t send closes, its parent hears, and the person isn’t alerted', async () => {
  const { r, review, alerts } = asked(async () => {
    throw withTransient(new Error('Overloaded.'), 529);
  });
  const retry = refusedRetry(r);
  await review();
  await waits(r);
  assert.ok(childSession(r).autoRetry, 'it waits for its provider');
  retry.fire();
  await r.gone();
  await until(() => r.results().length === 1, 'its parent to hear');
  assert.match(r.results()[0], /failed before it finished the task you gave it/);
  assert.deepEqual(alerts, [], 'the person isn’t alerted to what its parent acts on');
});

test('#2556 one whose cut-off reply Postbox couldn’t send again at its quota’s reset closes, and the person isn’t alerted', async () => {
  const { r, review, alerts } = asked(async () => {
    throw withQuota(new Error('Out of quota.'), { until: Date.now() + 200 });
  });
  r.rt.turnService.retry = async () => {
    throw new Error('The run clock is paused.');
  };
  await review();
  await r.gone();
  assert.equal(r.line().state, 'failed');
  await until(() => r.results().length === 1, 'its parent to hear');
  assert.deepEqual(alerts, [], 'the person isn’t alerted to what its parent acts on');
});

test('#2556 one that stays for a review of its own the person hasn’t read alerts them once when its retry can’t be sent', async () => {
  const { r, review, alerts } = asked(async (c) => {
    const block = { id: 'own-1', type: 'review', version: 1, fallback: 'Read my draft', format: 'markdown', content: '# Draft', required: ['you'] };
    assert.equal(c.tools.show_block({ block }).ok, true);
    throw withTransient(new Error('Overloaded.'), 529);
  });
  const retry = refusedRetry(r);
  await review();
  await waits(r);
  retry.fire();
  await until(() => alerts.length, 'the person to be alerted');
  await sleep(60);
  assert.ok(r.child() && !r.rt.delivery.leaving.has(childSession(r).id), 'it stays for its review');
  assert.deepEqual(alerts, [`@${childSession(r).handle}’s reply failed`]);
});

test('#2556 an agent with no parent whose retry can’t be sent alerts the person once', async () => {
  const r = setup();
  const alerts = alertsOf(r);
  r.play.planner.push(async () => {
    throw withTransient(new Error('Overloaded.'), 529);
  });
  const retry = refusedRetry(r);
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  const planner = () => sessionOf(r, 'planner');
  await until(() => planner()?.autoRetry, 'its wait to try again');
  retry.fire();
  await until(() => alerts.length, 'the person to be alerted');
  await sleep(60);
  assert.deepEqual(alerts, ['@planner’s reply failed']);
  assert.equal(planner().needs?.kind, 'failed');
});
