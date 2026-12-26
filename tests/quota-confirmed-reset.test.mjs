// A refusal with no time, by one rule (#2825, and #2826’s review): a confirmed reset, the harness’s or a window at 100%
// with its reset ahead, beats an estimate, and an estimate never keeps an agent out longer than it needs to
// (server/turn-quota.mjs, undated). The clock is held, and the steps set the order of reports and refusals.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { stopTimers } from '../server/runtime-close.mjs';
import { DAY, HOUR, mark, refusedUndated, room, waitFor } from './quota-undated-fixture.mjs';
import { ScriptedAdapter, settle } from './side-threads-fixture.mjs';

/** Codex’s two windows: the 5-hour one at `used`, resetting at `at` (or not saying, for undefined), and the weekly one. */
const windows = (/** @type {number} */ used, /** @type {number | undefined} */ at, /** @type {any} */ week) => [
  { name: '5 h', used, resetsAt: at },
  { name: '7 d', ...week },
];

/** Runs `go` with the clock at `clock.now`, which it may move; the real clock comes back after. @param {(clock: { now: number }) => Promise<void>} go */
async function withClock(go) {
  const real = Date.now;
  const clock = { now: real() };
  Date.now = () => clock.now;
  try {
    await go(clock);
  } finally {
    Date.now = real;
  }
}

/** The marks a restart reads back from the same store. @param {any} f */
function afterRestart(f) {
  stopTimers(f.rt);
  const again = new Runtime({ store: f.store, adapters: new AdapterRegistry().register(new ScriptedAdapter()), config: f.rt.config });
  const marks = [f.alpha, f.beta].map((se) => again.s.sessions[se.id].quota?.until);
  stopTimers(again);
  return marks;
}

test('#2825 a 5-hour window at 100% after a weekly one’s higher estimate gives every agent the 5-hour reset, after a restart too', () =>
  withClock(async ({ now }) => {
    const soon = now + HOUR;
    const week = { used: 0.97, resetsAt: now + 3 * DAY };
    const f = room();
    f.steps.alpha.push(refusedUndated(windows(0.96, soon, week)));
    f.steps.beta.push(async (/** @type {any} */ c) => {
      await waitFor(() => mark(f, f.beta), '@alpha’s refusal marked @beta');
      await refusedUndated(windows(1, soon, week))(c);
    });
    f.rt.sendMessage(f.t.id, { text: '@alpha @beta go' });
    await settle(f.rt);
    assert.deepEqual(mark(f, f.alpha), { until: soon, from: 'mock' }, 'the confirmed reset, not the weekly window’s days off');
    assert.deepEqual(mark(f, f.beta), { until: soon, from: 'mock' });
    assert.deepEqual(afterRestart(f), [soon, soon]);
  }));

for (const [form, resetsAt] of /** @type {[string, number | undefined][]} */ ([
  ['no date', undefined],
  ['a date passed', Date.now() - 1],
]))
  test(`#2825 a more-used window with ${form} doesn’t hide another window’s reset ahead, after a restart too`, () =>
    withClock(async ({ now }) => {
      const soon = now + HOUR;
      const f = room();
      f.steps.beta.push(refusedUndated(windows(0.96, soon, { used: 0.99, resetsAt })));
      f.rt.sendMessage(f.t.id, { text: '@beta go' });
      await settle(f.rt);
      assert.equal(mark(f, f.beta)?.until, soon, 'the 5-hour window’s reset, not none');
      assert.deepEqual(afterRestart(f), [soon, soon]);
    }));

for (const used of [1, 0.96])
  test(`#2825 refused again after the reset on a ${used * 100}% report from before it waits a minute, not for the weekly reset`, () =>
    withClock(async (clock) => {
      const soon = clock.now + HOUR;
      const week = { used: 0.97, resetsAt: clock.now + 3 * DAY };
      const f = room();
      f.steps.beta.push(refusedUndated(windows(1, soon, week)));
      f.rt.sendMessage(f.t.id, { text: '@beta go' });
      await settle(f.rt);
      assert.equal(mark(f, f.beta)?.until, soon);
      // Just past the reset, the cut-off work goes again, and Codex refuses it on a report that still has the old window.
      clock.now = soon + 1;
      f.steps.beta.push(refusedUndated(windows(used, soon, week)));
      await f.rt.turnService.quotaAgain(f.beta.id);
      await settle(f.rt);
      assert.equal(f.adapter.calls.length, 2, 'the work went again at the reset');
      assert.deepEqual(mark(f, f.beta), { until: clock.now + 60_000, tries: 1, from: 'mock' });
      stopTimers(f.rt);
    }));
