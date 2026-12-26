// A refusal its harness gave no time, as Codex’s are (#2825): it waits for a reset still ahead, from the agents’ marks or
// the usage last reported, so the agent goes on by itself after the reset, not only once the person writes
// (server/turn-quota.mjs, undated). The order of reports and refusals is set by the steps themselves.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { stopTimers } from '../server/runtime-close.mjs';
import { quotaOut } from '../shared/agent-state.mjs';
import { DAY, fiveHours, HOUR, mark, nextTurn, orderA, orderB, refusedAt, refusedUndated, room, waitFor, withClockHeld } from './quota-undated-fixture.mjs';
import { ScriptedAdapter, settle } from './side-threads-fixture.mjs';

test('#2825 a report at 99% between two refusals keeps the reset the first one set, not the later one it gives, for every agent', async () => {
  const until = Date.now() + HOUR;
  const f = await orderA(until);
  assert.deepEqual(f.firstMark, { until, from: 'mock' }, 'the first refusal marks @beta until the reset');
  assert.deepEqual(mark(f, f.alpha), { until, from: 'mock' });
  assert.deepEqual(mark(f, f.beta), { until, from: 'mock' });
  stopTimers(f.rt);
});

test('#2825 a refusal whose last report was under 100% takes that window’s reset', async () => {
  const until = Date.now() + HOUR;
  const f = await orderB(until);
  assert.deepEqual(mark(f, f.beta), { until, from: 'mock' });
  assert.deepEqual(mark(f, f.alpha), { until, from: 'mock' }, 'its teammate on the quota too');
  stopTimers(f.rt);
});

test('#2825 after the reset, the cut-off work goes again and a teammate’s mention starts it, with no message from the person', async () => {
  const { f, until, started } = await withClockHeld(async (at) => {
    const until = at + 150;
    const f = await orderB(until);
    f.rt.delivery.send({ sessionId: f.beta.id, threadId: f.t.id, source: 'mention', text: '@beta check the run', from: 'alpha' });
    await settle(f.rt);
    assert.equal(f.adapter.calls.length, 1, 'the mention waits while @beta is out');
    return { f, until, started: nextTurn(f.steps, 'beta') };
  });
  assert.ok((await started) >= until, 'not before the reset');
  await settle(f.rt);
  const [after, ...more] = f.adapter.calls.slice(1);
  assert.equal(more.length, 0, 'one turn takes both');
  const said = JSON.stringify(after.message);
  assert.match(said, /Postbox sent it again/, 'the cut-off work went again');
  assert.match(said, /@beta go/);
  assert.match(said, /@beta check the run/, 'with the mention that waited');
  assert.equal(quotaOut(f.rt.s.sessions[f.beta.id]), false);
  assert.equal(f.rt.s.sessions[f.beta.id].quotaCut ?? null, null, 'nothing cut off is left');
  assert.equal(f.store.items(f.t.id).filter((i) => i.kind === 'user').length, 1, 'the person wrote nothing more');
  stopTimers(f.rt);
});

test('#2825 a restart between the refusals and the reset keeps the time, and wakes the agent at it', async () => {
  const { again, after, until, started } = await withClockHeld(async (at) => {
    const until = at + 150;
    const f = await orderA(until);
    stopTimers(f.rt);
    const after = new ScriptedAdapter();
    const again = new Runtime({ store: f.store, adapters: new AdapterRegistry().register(after), config: f.rt.config });
    after.rt = again;
    for (const se of [f.alpha, f.beta]) assert.equal(again.s.sessions[se.id].quota?.until, until, 'the mark is kept');
    const started = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('nothing started after the restart')), 2000);
      after.next.push(async (/** @type {any} */ c) => {
        clearTimeout(timer);
        resolve(Date.now());
        c.text('ok');
      });
    });
    again.drainAll();
    return { again, after, until, started };
  });
  assert.ok((await started) >= until, 'not before the reset');
  await settle(again);
  assert.ok(after.calls.length >= 1);
  stopTimers(again);
});

test('#2825 a refusal with no time anywhere stays out with none, until a later refusal reports a window ahead', async () => {
  const f = room();
  f.steps.beta.push(refusedUndated(null));
  f.rt.sendMessage(f.t.id, { text: '@beta go' });
  await settle(f.rt);
  assert.deepEqual(mark(f, f.beta), { until: null, from: 'mock' }, 'no time: out until a turn on it ends well, or the person writes');
  f.rt.delivery.send({ sessionId: f.beta.id, threadId: f.t.id, source: 'mention', text: '@beta check the run', from: 'alpha' });
  await settle(f.rt);
  assert.equal(f.adapter.calls.length, 1, 'a teammate’s mention doesn’t start it');
  // The person writes, and Codex refuses that turn too, having reported its window at 96%.
  const until = Date.now() + HOUR;
  f.steps.beta.push(refusedUndated(fiveHours(0.96, until)));
  f.rt.sendMessage(f.t.id, { text: '@beta try again' });
  await settle(f.rt);
  assert.equal(mark(f, f.beta)?.until, until);
  stopTimers(f.rt);
});

test('#2825 a refusal with its own time keeps it, over a mark still ahead and a reported window', async () => {
  const later = Date.now() + 3 * HOUR;
  const f = room();
  f.steps.beta.push(refusedAt(later, fiveHours(1, later)));
  f.rt.sendMessage(f.t.id, { text: '@beta go' });
  await settle(f.rt);
  assert.equal(mark(f, f.alpha)?.until, later);
  const said = Date.now() + HOUR;
  f.steps.alpha.push(refusedAt(said, fiveHours(0.96, later)));
  f.rt.sendMessage(f.t.id, { text: '@alpha go' });
  await settle(f.rt);
  assert.deepEqual(mark(f, f.alpha), { until: said, from: 'mock' });
  assert.deepEqual(mark(f, f.beta), { until: said, from: 'mock' });
  stopTimers(f.rt);
});

test('#2825 two agents refused at the same moment, after a report at 99%, both wait for its reset', async () => {
  const until = Date.now() + HOUR;
  const f = room();
  let go = () => {};
  const together = new Promise((r) => {
    go = () => r(undefined);
  });
  let ready = 0;
  const step = async (/** @type {any} */ c) => {
    if (++ready === 2) go();
    await together;
    await refusedUndated(fiveHours(0.99, until))(c);
  };
  f.steps.alpha.push(step);
  f.steps.beta.push(step);
  f.rt.sendMessage(f.t.id, { text: '@alpha @beta go' });
  await settle(f.rt);
  assert.equal(mark(f, f.alpha)?.until, until);
  assert.equal(mark(f, f.beta)?.until, until);
  stopTimers(f.rt);
});

test('#2825 a refusal with no time keeps a later reset still ahead over an earlier window’s', async () => {
  const week = Date.now() + 3 * DAY;
  const soon = Date.now() + 2 * HOUR;
  const windows = (/** @type {number} */ used) => [
    { name: '5 h', used: 0.5, resetsAt: soon },
    { name: '7 d', used, resetsAt: week },
  ];
  const f = room();
  f.steps.alpha.push(refusedUndated(windows(1)));
  f.steps.beta.push(async (/** @type {any} */ c) => {
    await waitFor(() => mark(f, f.beta), '@alpha’s refusal marked @beta');
    await refusedUndated(windows(0.99))(c);
  });
  f.rt.sendMessage(f.t.id, { text: '@alpha @beta go' });
  await settle(f.rt);
  assert.equal(mark(f, f.alpha)?.until, week);
  assert.equal(mark(f, f.beta)?.until, week);
  stopTimers(f.rt);
});

test('#2825 a reset that passes before a second refusal is recorded waits a minute, as a wrong reset does', async () => {
  const real = Date.now;
  let now = real();
  Date.now = () => now;
  try {
    const until = now + HOUR;
    const f = room();
    f.steps.alpha.push(refusedUndated(fiveHours(1, until)));
    f.steps.beta.push(async (/** @type {any} */ c) => {
      await waitFor(() => mark(f, f.beta), '@alpha’s refusal marked @beta');
      now = until + 5;
      await refusedUndated(fiveHours(1, until))(c);
    });
    f.rt.sendMessage(f.t.id, { text: '@alpha @beta go' });
    await settle(f.rt);
    assert.deepEqual(mark(f, f.beta), { until: until + 5 + 60_000, tries: 1, from: 'mock' });
    stopTimers(f.rt);
  } finally {
    Date.now = real;
  }
});

test('#2825 refused again as the reset wakes it waits a minute, on a stale report or a fresh one under 100%', async () => {
  for (const fresh of [false, true]) {
    const { f, until, started } = await withClockHeld(async (at) => {
      const until = at + 150;
      const f = await orderB(until);
      // The turn that redoes the cut-off work is refused too: Codex still says the old window, or already a new one whose
      // reset, hours off, is only an estimate, and the reset just shown wrong was one.
      const again = refusedUndated(fresh ? fiveHours(0.96, at + 5 * HOUR) : fiveHours(1, until));
      return { f, until, started: nextTurn(f.steps, 'beta', again) };
    });
    const at = await started;
    assert.ok(at >= until);
    await settle(f.rt);
    const got = mark(f, f.beta);
    assert.equal(got?.tries, 1, 'counted as a reset that was wrong');
    assert.ok(got.until >= at + 60_000 && got.until <= Date.now() + 60_000, `a minute on, after a ${fresh ? 'fresh' : 'stale'} report`);
    stopTimers(f.rt);
  }
});
