// The UAT’s check that a need leads to something (#2294; tools/uat/room-checks-needs.mjs, needs-nothing): it reads the
// run’s events, so it finds a need stuck only while a turn ran, which the state at the next step no longer shows and
// needs-jump-missed sees only if the tester happened to click.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runChecks } from '../tools/uat/room-checks.mjs';
import { NEEDS_CHECKS } from '../tools/uat/room-checks-needs.mjs';
import { keepEvent } from '../tools/uat/room-events.mjs';
import { rig, settled } from './remote-turns-helpers.mjs';
import { back, lose, STARTS } from './remote-turns-lost-fixture.mjs';

const findings = (/** @type {any} */ facts) => runChecks({ state: { items: {} }, ...facts }, { checks: NEEDS_CHECKS });
const session = (/** @type {string | null} */ itemId, state = 'think', kind = 'failed') => ({
  type: 'session',
  data: { id: 'se_1', handle: 'coder', state, updatedAt: 1000, needs: itemId && { kind, itemId } },
});
const reply = { type: 'item.add', data: { threadId: 't1', item: { id: 'it_1', kind: 'agent', status: 'failed' } } };
const replaced = { type: 'item.patch', data: { threadId: 't1', id: 'it_1', patch: { status: 'replaced', text: '' } } };
const numbered = (/** @type {any[]} */ list) => list.map((e, i) => ({ seq: i + 1, ...e }));

test('needs-nothing: a need still on a replaced reply at the session’s next event is found, though the turn’s end cleared it', () => {
  const stuck = numbered([reply, session('it_1', 'failed'), replaced, session('it_1'), session('it_1', 'tool'), session(null, 'idle')]);
  const [found, ...more] = findings({ events: stuck });
  assert.deepEqual([found.check, found.issue, more], ['needs-nothing', 2294, []]);
  assert.equal(found.title, '@coder needed you for something that wasn’t there');
  assert.match(found.evidence, /^Its failed need named it_1, a reply its replay replaced, which the page doesn’t draw, while it was “tool”/);
  assert.equal(findings({ events: numbered([reply, session('it_1', 'failed'), replaced]) }).length, 1, 'nor did anything come after');
});

test('needs-nothing: a need let go of in the write after its reply is replaced is right, and so is one on a reply still shown', () => {
  assert.deepEqual(findings({ events: numbered([reply, session('it_1', 'failed'), replaced, session(null), session(null, 'idle')]) }), []);
  assert.deepEqual(findings({ events: numbered([reply, session('it_1', 'failed'), session('it_1', 'failed')]) }), []);
});

test('needs-nothing: a need on an item that’s nowhere is found, unless the recording lost events', () => {
  const events = numbered([session('it_gone', 'needs', 'block'), session('it_gone', 'needs', 'block')]);
  assert.match(findings({ events })[0].evidence, /named it_gone, an item that isn’t in any conversation/);
  assert.deepEqual(findings({ events, gaps: [{ lost: 'events' }] }), []);
  assert.deepEqual(findings({ events, state: { items: { t1: [{ id: 'it_gone' }] } } }), [], 'one from before the recording');
  const counted = numbered([session('it_gone', 'needs', 'denial'), session('it_gone', 'needs', 'denial')]);
  assert.deepEqual(findings({ events: counted }), [], 'a kind that isn’t counted needs no one');
});

test('needs-nothing: what Postbox records of a turn lost and replayed passes, and fails with the need left as it was', async () => {
  const r = rig();
  /** @type {any[]} */
  const events = [];
  const sessions = new Map();
  let seq = 0;
  r.store.subscribe((/** @type {any} */ { type, data }) => {
    const e = keepEvent(++seq, type, structuredClone(data), sessions);
    if (e) events.push(e);
  });
  for (const [id, se] of Object.entries(r.store.state.sessions)) sessions.set(id, structuredClone(se));
  const turn = await STARTS['another agent woke'](r);
  const lost = await lose(r);
  await back(r, turn);
  r.d.end(turn);
  await settled(r);
  assert.deepEqual(findings({ events }), []);
  // As it was before #2294: every write of the replay still named the replaced reply, until the turn ended.
  const at = events.findIndex((e) => e.type === 'item.patch' && e.data.patch?.status === 'replaced');
  const asItWas = events.map((e, i) =>
    i > at && e.type === 'session' && e.data.id === r.se().id && e.data.state !== 'idle'
      ? { ...e, data: { ...e.data, needs: { kind: 'failed', itemId: lost.id } } }
      : e,
  );
  assert.equal(findings({ events: asItWas }).length, 1);
});
