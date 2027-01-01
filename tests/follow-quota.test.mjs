// A follow whose agent is out of quota (#2900): in a live room, news it had queued started a turn hours after the pull
// request merged. It watches on instead, and the first read once the agent is back decides what’s still news.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { pollChecks, sinceFor } from '../server/checks-wake.mjs';
import { Runtime } from '../server/runtime.mjs';
import { scheduleWakeTool } from '../server/schedule-tools.mjs';
import { fireScheduledWake } from '../server/scheduled-wakes.mjs';
import { ScriptedAdapter, settle, setup } from './side-threads-fixture.mjs';

const MIN = 60_000;
const PR = { repo: 'acme/web', number: 12 };
const iso = (ms) => new Date(ms).toISOString();
const pending = (f) => Object.values(f.store.state.schedules);
const turns = (f) => f.adapter.calls.filter((c) => c.handle === 'alpha').length;
const notes = (f) => JSON.stringify(f.adapter.calls.at(-1).parts);
const waiting = (f) => f.rt.delivery.inbox(f.alpha.id).filter((e) => e.state === 'waiting');
const ago = (ms = 30_000) => iso(Date.now() - ms);
const check = () => [{ name: 'build', bucket: 'pass', completedAt: ago() }];
const ready = () => ({ kind: 'labeled', at: ago(), label: 'ready for integrator' });
const asked = () => ({ kind: 'review', at: ago(), by: 'lead', state: 'CHANGES_REQUESTED', body: 'Add a test.' });

/** One read of GitHub for the agent’s only wake, two minutes after the last, and the turn it starts, if any. */
async function read(t, f, got) {
  await pollChecks(f.rt, pending(f)[0].id, fireScheduledWake, async () => ({ checks: [], news: [], reviewed: [], state: 'OPEN', ...got }));
  await settle(f.rt);
  t.mock.timers.tick(2 * MIN);
}

/** An agent whose pull request Postbox follows, and which then ran out of quota until the time given, or an unknown one. */
async function outWhileFollowed(t, until) {
  const f = setup();
  t.after(() => {
    for (const sc of pending(f)) f.rt.cancelSchedule(sc.id);
  });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-01T09:30:00Z') });
  assert.equal(scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, () => true).ok, true);
  t.mock.timers.tick(MIN);
  await read(t, f, { checks: check() });
  assert.equal(turns(f), 1, 'its own wait woke it');
  f.rt.sessions.update(f.alpha.id, { state: 'failed', quota: { until: until === null ? null : Date.now() + until, from: 'mock' } });
  return f;
}

/** The quota is back, however Postbox learned it: what waited in the inbox goes. */
async function back(f, rt = f.rt) {
  rt.sessions.update(f.alpha.id, { quota: null });
  rt.delivery.wake(f.alpha.id);
  await settle(rt);
}

test('news of a pull request that merged while its agent was out of quota starts no turn', async (t) => {
  const f = await outWhileFollowed(t, 60 * MIN);
  const news = [ready(), asked()];
  await read(t, f, { checks: check(), news });
  assert.deepEqual(waiting(f), [], 'nothing waits for the reset');
  await read(t, f, { news, state: 'MERGED' });
  assert.deepEqual(pending(f), [], 'the merge ended the follow');
  await back(f);
  assert.equal(turns(f), 1);
});

test('a pull request closed without a merge ends the follow, or is told once its agent is back, as for any agent', async (t) => {
  const quiet = await outWhileFollowed(t, 60 * MIN);
  await read(t, quiet, { state: 'CLOSED' });
  assert.deepEqual(pending(quiet), [], 'with nothing new to say, it ends');
  await back(quiet);
  assert.equal(turns(quiet), 1);
  t.mock.timers.reset();
  const f = await outWhileFollowed(t, 60 * MIN);
  const news = [asked()];
  await read(t, f, { news, state: 'CLOSED' });
  assert.deepEqual(waiting(f), []);
  await back(f);
  await read(t, f, { news, state: 'CLOSED' });
  assert.equal(turns(f), 2, 'a review beside the close is still told');
  assert.match(notes(f), /reviewed it \(changes requested\)/);
});

test('a change request still open when the quota is back starts one turn with all the news, at any kind of reset', async (t) => {
  const resets = {
    'at the time given': [60 * MIN, (f) => t.mock.timers.tick(61 * MIN) ?? f.rt.delivery.wake(f.alpha.id)],
    'before the time given': [60 * MIN, back],
    'with no time given': [null, back],
  };
  for (const [name, [until, reset]] of Object.entries(resets)) {
    t.mock.timers.reset();
    const f = await outWhileFollowed(t, until);
    const news = [asked()];
    await read(t, f, { news });
    news.push(ready());
    await read(t, f, { news, checks: check() });
    assert.equal(turns(f), 1, name);
    await reset(f);
    await read(t, f, { news, checks: check() });
    assert.equal(turns(f), 2, name);
    assert.match(notes(f), /reviewed it \(changes requested\); the label “ready for integrator” was added.*checks ended/, name);
    await read(t, f, { news, checks: check().map((c) => ({ ...c, completedAt: ago(60 * MIN) })) });
    assert.equal(turns(f), 2, `${name}: told once`);
  }
});

test('a restart while the agent is out queues nothing, and the news still comes once it’s back', async (t) => {
  const f = await outWhileFollowed(t, 60 * MIN);
  const news = [asked()];
  await read(t, f, { news });
  const old = f.rt;
  for (const id of [...old.timers.keys()]) clearTimeout(old.timers.get(id));
  const adapter = new ScriptedAdapter();
  f.rt = new Runtime({ store: f.store, adapters: new AdapterRegistry().register(adapter), config: old.config });
  adapter.rt = f.rt;
  f.adapter = adapter;
  sinceFor(f.alpha.id, PR); // What earlier reads heard is kept in memory, so the restart loses it.
  f.rt.rearmSchedules();
  f.rt.drainAll();
  await settle(f.rt);
  assert.deepEqual(waiting(f), []);
  await read(t, f, { news });
  assert.deepEqual(waiting(f), []);
  await back(f);
  assert.equal(turns(f), 0, 'nothing old was queued');
  await read(t, f, { news });
  assert.equal(turns(f), 1);
  assert.match(notes(f), /changes requested/);
});

test('an agent that’s back and waits on the pull request itself, before the next read, is told what came while it was out', async (t) => {
  const f = await outWhileFollowed(t, 60 * MIN);
  sinceFor(f.alpha.id, PR); // as after a restart
  const news = [asked()];
  await read(t, f, { news });
  await back(f);
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, () => true);
  await read(t, f, { news });
  assert.equal(turns(f), 2);
  assert.match(notes(f), /changes requested/);
});

test('a follow’s news for an agent that’s only busy waits in its inbox', async (t) => {
  const f = await outWhileFollowed(t, 60 * MIN);
  await back(f);
  let release = () => {};
  const held = new Promise((r) => {
    release = r;
  });
  f.adapter.next.push(async (c) => {
    await held;
    c.text('ok');
  });
  await f.rt.sendMessage(f.t.id, { text: '@alpha build it' });
  while (turns(f) < 2) await new Promise((r) => setTimeout(r, 1));
  await pollChecks(f.rt, pending(f)[0].id, fireScheduledWake, async () => ({ checks: [], news: [asked()], reviewed: [], state: 'OPEN' }));
  assert.equal(waiting(f).length, 1);
  release();
  await settle(f.rt);
  assert.equal(turns(f), 3);
});

test('an agent’s own wait, unlike a follow, still queues what it found while the agent is out', async (t) => {
  const f = await outWhileFollowed(t, 60 * MIN);
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, () => true);
  t.mock.timers.tick(MIN);
  await read(t, f, { news: [asked()] });
  assert.equal(waiting(f).length, 1);
});

test('a follow canceled while GitHub was read, its agent out of quota, isn’t read again', async (t) => {
  const f = await outWhileFollowed(t, 60 * MIN);
  const [{ id }] = pending(f);
  await pollChecks(f.rt, id, fireScheduledWake, async () => {
    f.rt.cancelSchedule(id);
    return { checks: [], news: [asked()], reviewed: [], state: 'OPEN' };
  });
  assert.deepEqual(pending(f), []);
  assert.equal(f.rt.timers.has(`${id}:checks`), false);
});
