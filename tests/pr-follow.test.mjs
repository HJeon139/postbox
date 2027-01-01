// A pull request an agent waited on stays watched after the turn that wait woke (#2900). In one room none of 54 “ready”
// labels was followed by the second schedule_wake a review needs, and 17 of 19 requests for changes found no one waiting.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pollChecks } from '../server/checks-wake.mjs';
import { scheduleWakeTool } from '../server/schedule-tools.mjs';
import { fireScheduledWake } from '../server/scheduled-wakes.mjs';
import { roomLine } from '../shared/room-line.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const gh = () => true;
const iso = (ms) => new Date(ms).toISOString();
const pending = (f) => Object.values(f.store.state.schedules);
const line = (f, sc) => f.store.items(f.t.id).find((i) => i.scheduleId === sc.id);
const turns = (f) => f.adapter.calls.filter((c) => c.handle === 'alpha').length;
const wait = (f, se = f.alpha) => scheduleWakeTool(f.rt, se.id, { checks: 'acme/web#12', note: 'Label it ready if green.' }, gh);

/** One read of GitHub for a wake, and the turn it starts, if any. */
async function read(f, sc, got) {
  await pollChecks(f.rt, sc.id, fireScheduledWake, async () => ({ checks: [], news: [], state: 'OPEN', ...got }));
  await settle(f.rt);
}
const green = (at = Date.now()) => [{ name: 'build', bucket: 'pass', completedAt: iso(at) }];

/** An agent whose checks passed, its turn of 20 s ended: what waits for it then. */
async function passed(t) {
  const f = setup();
  t.after(() => {
    for (const sc of pending(f)) f.rt.cancelSchedule(sc.id);
  });
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T06:08:00Z') });
  assert.equal(wait(f).ok, true);
  const checks = green();
  t.mock.timers.tick(5000);
  f.adapter.next.push(async (c) => {
    t.mock.timers.tick(20_000);
    c.text('Labeled it ready.');
  });
  await read(f, pending(f)[0], { checks });
  assert.equal(turns(f), 1, 'its checks ending woke it');
  return { f, checks };
}

test('a review after the checks’ turn wakes the agent, which asked for no second wait, and so does the next one', async (t) => {
  const { f, checks } = await passed(t);
  for (const n of [2, 3]) {
    const [sc, ...others] = pending(f);
    assert.ok(sc, 'Postbox still watches the pull request');
    assert.deepEqual(others, []);
    await read(f, sc, { checks });
    assert.equal(turns(f), n - 1, 'nothing new wakes no one');
    await read(f, sc, { checks, news: [{ kind: 'review', at: iso(Date.now() + n * 1000), by: 'lead', state: 'CHANGES_REQUESTED' }] });
    assert.equal(turns(f), n);
    assert.match(JSON.stringify(f.adapter.calls.at(-1).message), /“lead” reviewed it \(changes requested\)/);
  }
});

test('the agent’s own label wakes no one, and a review that came during its turn does', async (t) => {
  const { f, checks } = await passed(t);
  const label = { kind: 'labeled', at: '2026-12-27T06:08:10Z', label: 'ready' };
  await read(f, pending(f)[0], { checks, news: [label] });
  assert.equal(turns(f), 1, 'its own label, set in its turn, isn’t news');
  await read(f, pending(f)[0], { checks, news: [label, { kind: 'review', at: '2026-12-27T06:08:15Z', by: 'lead', state: 'COMMENTED' }] });
  assert.equal(turns(f), 2);
  t.mock.timers.tick(MIN);
  await read(f, pending(f)[0], { checks, news: [{ kind: 'labeled', at: iso(Date.now()), label: 'changes requested' }] });
  assert.equal(turns(f), 3, 'a label change after the turn is');
});

test('a follow ends with no turn when its pull request merges, closes or doesn’t exist, or after a week', async (t) => {
  const missing = { checks: null, news: null, state: undefined, unread: [{ what: 'checks', why: 'Could not resolve to a PullRequest' }] };
  for (const got of [{ state: 'MERGED', news: [{ kind: 'labeled', at: iso(Date.now() + DAY), label: 'approved' }] }, { state: 'CLOSED' }, missing, null]) {
    const { f } = await passed(t);
    const [sc] = pending(f);
    assert.ok(sc.at > Date.now() + 6 * DAY);
    if (got) await read(f, sc, got);
    else fireScheduledWake(f.rt, sc.id);
    await settle(f.rt);
    assert.equal(turns(f), 1, JSON.stringify(got));
    assert.deepEqual(pending(f), [], 'nothing watches it any more');
    assert.equal(line(f, sc).status, 'ended');
  }
});

test('a pull request closed with a review still tells the agent', async (t) => {
  const { f } = await passed(t);
  await read(f, pending(f)[0], { state: 'CLOSED', news: [{ kind: 'review', at: iso(Date.now() + 1000), by: 'lead', state: 'COMMENTED' }] });
  assert.equal(turns(f), 2);
});

test('reads gh can’t answer never wake the agent of a follow: each would be a paid turn, for days', async (t) => {
  const { f } = await passed(t);
  const [sc] = pending(f);
  const down = { checks: null, news: null, state: undefined, unread: [{ what: 'checks', why: 'HTTP 502' }] };
  for (let i = 0; i < 5; i++) await read(f, sc, down);
  assert.equal(turns(f), 1);
  assert.equal(f.rt.timers.has(`${sc.id}:checks`), true, 'it reads again later');
});

test('an agent that waits on the pull request itself isn’t woken twice for one change', async (t) => {
  const { f, checks } = await passed(t);
  const [follow] = pending(f);
  assert.equal(wait(f).ok, true);
  assert.equal(pending(f).length, 1, 'its own wait takes the follow’s place');
  assert.notEqual(pending(f)[0].id, follow.id);
  assert.equal(line(f, follow).status, 'replaced', 'nobody canceled it');
  const label = { kind: 'labeled', at: iso(follow.checks.follow - 2000), label: 'ready' };
  await read(f, pending(f)[0], { checks, news: [label] });
  assert.equal(turns(f), 1, 'and keeps what the follow knew to be the agent’s own');
  f.adapter.next.push(async (c) => {
    wait(f);
    c.text('Pushed a fix; waiting on its checks.');
  });
  await read(f, pending(f)[0], { checks, news: [{ kind: 'review', at: iso(Date.now() + 1000), by: 'lead', state: 'COMMENTED' }] });
  assert.equal(turns(f), 2);
  assert.equal(pending(f).length, 1, 'a wait set in the turn is the only one after it');
  assert.equal(pending(f)[0].checks.follow, undefined);
});

test('a timed wake, a stopped turn and a temporary agent leave nothing watching', async (t) => {
  const f = setup();
  t.after(() => {
    for (const sc of pending(f)) f.rt.cancelSchedule(sc.id);
  });
  scheduleWakeTool(f.rt, f.alpha.id, { in_minutes: 5 }, gh);
  fireScheduledWake(f.rt, pending(f)[0].id);
  await settle(f.rt);
  assert.deepEqual(pending(f), []);
  f.adapter.next.push(async () => {
    throw Object.assign(new Error('stopped'), { name: 'AbortError' });
  });
  wait(f);
  await read(f, pending(f)[0], { checks: green() });
  assert.deepEqual(pending(f), [], 'the person stopped it');
  const persona = f.rt.personas.forSession(f.alpha);
  f.store.emit('persona', { ...persona, child: { by: f.beta.id } });
  wait(f);
  const before = turns(f);
  await read(f, pending(f)[0], { checks: green(Date.now() + 2000) });
  assert.equal(turns(f), before + 1);
  assert.deepEqual(pending(f), [], 'a temporary agent would stay a week for it');
});

test('an agent retired during the turn its wait started leaves nothing watching', async (t) => {
  const f = setup();
  t.after(() => {
    for (const sc of pending(f)) f.rt.cancelSchedule(sc.id);
  });
  wait(f);
  f.adapter.next.push(async (c) => {
    f.rt.sessions.update(f.alpha.id, { retiredFork: true });
    c.text('Done.');
  });
  await read(f, pending(f)[0], { checks: green(Date.now() + 2000) });
  assert.equal(turns(f), 1);
  assert.deepEqual(pending(f), []);
});

test('a follow survives a restart, and one due while Postbox was off ends with no turn', async (t) => {
  const { f, checks } = await passed(t);
  const [sc] = pending(f);
  f.rt.rearmSchedules();
  assert.equal(f.rt.timers.has(`${sc.id}:checks`), true);
  await read(f, sc, { checks, news: [{ kind: 'review', at: iso(Date.now() + 1000), by: 'lead', state: 'APPROVED' }] });
  assert.equal(turns(f), 2);
  const [next] = pending(f);
  f.store.emit('schedule', { ...next, at: Date.now() - 1 });
  f.rt.rearmSchedules();
  await new Promise((r) => setTimeout(r, 5));
  await settle(f.rt);
  assert.equal(turns(f), 2);
  assert.deepEqual(pending(f), []);
});

test('a follow hides no stall: the room’s line, and the time its last item has, are as with no wake', async (t) => {
  const { f } = await passed(t);
  const [sc] = pending(f);
  assert.ok(line(f, sc).at <= Date.now(), 'its line is dated now, not a week ahead');
  const sessions = [f.store.state.sessions[f.alpha.id]];
  const room = roomLine({ sessions, schedules: f.store.state.schedules, lastAt: Date.now() - 20 * MIN, now: Date.now() });
  assert.equal(room.kind, 'quiet');
});
