// A turn that doesn't move on keeps every turn's cards that counted when it started (#366; critic's review of #633 at
// e776d4b0): another agent's wake, a lint pass or an app check isn't the person moving on, so the tool requests and
// asking blocks of the turn before still count, mid-turn, at its end and after a restart. And a laptop's permission card
// left open across a restart is no longer the need (#721's first gap).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { offerNeed } from '../server/card-needs.mjs';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import { Runtime } from '../server/runtime.mjs';
import { askToSee } from '../server/view-app/consent.mjs';
import * as arrange from './arrange.mjs';
import { room } from './card-needs-fixture.mjs';
import { held, settle, sleep } from './side-threads-fixture.mjs';
import { until } from './stop-reply-fixture.mjs';

/** A second runtime on the same store, as a restart makes one: the sweep, then the laptop's cards expire. */
function restart(r) {
  const rt = new Runtime({
    store: r.store,
    adapters: new AdapterRegistry().register(r.adapter),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  settleInterrupted(rt);
  rt.expireStalePermissions();
  return rt;
}

/** Two tool requests from `turn_last`, the need on the first, then another agent wakes @alpha and its turn runs on. */
async function wokenWithTwoAsks(r) {
  const d1 = r.toolAsk('turn_last', 'ls');
  const d2 = r.toolAsk('turn_last', 'pwd');
  r.setNeed('toolask', d1.id);
  const work = held();
  r.adapter.next.push(work.step);
  r.rt.turnService.run(r.alpha.id, { kind: 'agent', from: '@beta', text: 'Here are the numbers.' }); // not you moving on
  await sleep(5);
  return { d1, d2, work };
}

test('critic’s probe: after a restart cuts off a wake, answering one tool request moves the need to the next, as on main', async () => {
  const r = room();
  const { d1, d2 } = await wokenWithTwoAsks(r);
  const rt = restart(r);
  await rt.act(r.t.id, d1.id, 'off');
  assert.equal(r.store.state.sessions[r.alpha.id].needs?.itemId, d2.id, 'd2 still waits');
  // Off tells the agent, which takes a turn; d2 still waits once it ends.
  await settle(rt);
  const se = r.store.state.sessions[r.alpha.id];
  assert.equal(se.needs?.itemId, d2.id, 'and after the turn the answer started');
  assert.equal(se.state, 'needs');
});

test('mid-turn: answering one tool request during a wake moves the need to the next, as on main', async () => {
  const r = room();
  const { d1, d2, work } = await wokenWithTwoAsks(r);
  await r.rt.act(r.t.id, d1.id, 'off');
  assert.equal(r.needs()?.itemId, d2.id, 'mid-turn');
  work.release();
  await settle(r.rt);
  assert.equal(r.needs()?.itemId, d2.id, 'and at the wake’s end');
});

test('a wake that ends leaves the turn before’s tool requests counting', async () => {
  const r = room();
  const { d1, work } = await wokenWithTwoAsks(r);
  work.release();
  await settle(r.rt);
  assert.equal(r.needs()?.kind, 'toolask', 'the tool requests still wait');
  await r.rt.act(r.t.id, d1.id, 'off');
  assert.equal(r.needs()?.kind, 'toolask', 'answering one leaves the other');
});

test('two wakes in a row: the first wake’s own tool requests still count once the second starts and a restart cuts it off', async () => {
  const r = room();
  const first = held();
  /** @type {any[]} */
  const mine = [];
  r.adapter.next.push(async (c, _m, se) => {
    const turnId = r.rt.turns.get(se.id).id;
    mine.push(r.toolAsk(turnId, 'git status'), r.toolAsk(turnId, 'git log'));
    await first.step(c);
  });
  r.rt.turnService.run(r.alpha.id, { kind: 'agent', from: '@beta', text: 'One.' });
  await sleep(5);
  first.release();
  await settle(r.rt);
  assert.equal(r.needs()?.kind, 'toolask');
  r.adapter.next.push(held().step);
  r.rt.turnService.run(r.alpha.id, { kind: 'agent', from: '@beta', text: 'Two.' });
  await sleep(5);
  const rt = restart(r);
  const [answered, other] = r.needs()?.itemId === mine[0].id ? mine : [mine[1], mine[0]];
  await rt.act(r.t.id, answered.id, 'off');
  assert.equal(r.store.state.sessions[r.alpha.id].needs?.itemId, other.id, 'the first wake’s other tool request');
});

test('moving on still clears the turn before’s tool requests, after a wake kept them', async () => {
  const r = room();
  const { work } = await wokenWithTwoAsks(r);
  work.release();
  await settle(r.rt);
  r.rt.sendMessage(r.t.id, { text: '@alpha carry on' }); // you move on
  await settle(r.rt);
  assert.equal(r.needs(), null, 'tool requests you moved past stay quiet (#69)');
  const se = r.store.state.sessions[r.alpha.id];
  assert.deepEqual(se.keptTurnIds ?? [], [], 'nothing kept after you move on');
});

test('#721’s first gap: a laptop’s permission card open across a restart leaves no need', async () => {
  const r = room();
  const p = r.permission();
  r.setNeed('permission', p.id);
  restart(r);
  const se = r.store.state.sessions[r.alpha.id];
  assert.equal(r.store.item(r.t.id, p.id).status, 'expired');
  assert.equal(se.needs, null, 'no need on an expired card');
  assert.equal(se.state, 'idle');
});

test('a wake keeps only turns still asking you something, so the list doesn’t grow with every wake', async () => {
  const r = room();
  r.toolAsk('turn_old', 'ls'); // a turn no longer counting: not kept
  r.adapter.next.push(async () => {});
  r.rt.turnService.run(r.alpha.id, { kind: 'agent', from: '@beta', text: 'One.' });
  await settle(r.rt);
  assert.deepEqual(r.store.state.sessions[r.alpha.id].keptTurnIds, [], 'turn_last asked nothing');
  const d = r.toolAsk(r.store.state.sessions[r.alpha.id].lastTurnId, 'pwd');
  r.adapter.next.push(async () => {});
  r.rt.turnService.run(r.alpha.id, { kind: 'agent', from: '@beta', text: 'Two.' });
  await settle(r.rt);
  assert.deepEqual(r.store.state.sessions[r.alpha.id].keptTurnIds, [d.turnId], 'only the wake that left a tool request open');
});

/** A failed reply of `turn_last` that is the need, with `marks` on it, and another agent’s wake that runs until let go. */
async function failedThenWake(r, marks = {}) {
  const f = arrange.post(r.rt, r.t.id, {
    kind: 'agent',
    sessionId: r.alpha.id,
    handle: 'alpha',
    turnId: 'turn_last',
    text: '',
    status: 'failed',
    error: 'x',
    ...marks,
  });
  arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'failed', itemId: f.id, text: 'failed' }, state: 'failed' });
  const work = held();
  r.adapter.next.push(work.step);
  r.rt.turnService.run(r.alpha.id, { kind: 'agent', from: '@beta', text: 'Here are the numbers.' });
  await sleep(5);
  assert.equal(r.needs()?.itemId, f.id, 'Retry waits while the wake runs (#366)');
  work.release();
  await settle(r.rt);
  return f;
}

test('#2646 a wake that goes well keeps a failed turn’s need and its Retry, as waiting on the person rather than failed', async () => {
  const r = room();
  const f = await failedThenWake(r);
  const se = r.store.state.sessions[r.alpha.id];
  assert.deepEqual([se.needs?.itemId, se.needs?.workedSince], [f.id, true], `Retry still waits, not ${JSON.stringify(se.needs)}`);
  assert.equal(se.state, 'needs');
});

test('#2646 …and ends it when the failed turn was the agent’s own wake, whose reply keeps its Retry', async () => {
  const r = room();
  const f = await failedThenWake(r, { ownWake: true });
  const se = r.store.state.sessions[r.alpha.id];
  assert.deepEqual([se.state, se.needs], ['idle', null]);
  assert.equal(r.store.items(r.t.id).find((x) => x.id === f.id)?.status, 'failed', 'the reply stays failed, so Retry stays');
});

/** A failed reply is the need, another agent wakes @alpha, and the wake asks a permission that takes the need. */
async function failedThenWakeWithPermission(r) {
  const f = arrange.post(r.rt, r.t.id, {
    kind: 'agent',
    sessionId: r.alpha.id,
    handle: 'alpha',
    turnId: 'turn_last',
    text: '',
    status: 'failed',
    error: 'boom',
  });
  arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'failed', itemId: f.id, text: 'boom' }, state: 'failed' });
  const work = held();
  r.adapter.next.push(work.step);
  r.rt.turnService.run(r.alpha.id, { kind: 'agent', from: '@beta', text: 'FYI.' });
  await sleep(5);
  const p = r.permission();
  offerNeed(r.rt, r.rt.s.sessions[r.alpha.id], { kind: 'permission', itemId: p.id, text: 'p' }, 'needs');
  return { f, p, work };
}

test('the packet’s probe: a wake’s permission answered, then its end, leaves the failed reply’s Retry as the need', async () => {
  const r = room();
  const { f, p, work } = await failedThenWakeWithPermission(r);
  r.rt.settlePermission(p.id, 'allowed');
  assert.equal(r.needs()?.itemId, f.id, 'mid-wake, once the permission is answered');
  work.release();
  await settle(r.rt);
  const se = r.rt.s.sessions[r.alpha.id];
  assert.equal(se.needs?.itemId, f.id, 'and at the wake’s end');
  assert.equal(se.state, 'needs', 'which went well, so it waits on the person rather than failing (#2646)');
});

test('…and a restart while the wake’s permission is the need leaves the failed reply’s Retry as the need', async () => {
  const r = room();
  const { f } = await failedThenWakeWithPermission(r);
  restart(r);
  const se = r.store.state.sessions[r.alpha.id];
  assert.equal(se.needs?.itemId, f.id);
  assert.equal(se.state, 'failed');
});

/** A block from a turn that no longer counts is the need (a restart kept it, as main does), then a wake runs. */
async function wakeOnOldBlock(r) {
  const b = r.block('turn_old');
  r.setNeed('block', b.id);
  const work = held();
  r.adapter.next.push(work.step);
  r.rt.turnService.run(r.alpha.id, { kind: 'agent', from: '@beta', text: 'FYI.' });
  await sleep(5);
  return { b, work };
}

test('a block from an older turn that was the need stays the need through a wake: only keptId keeps it', async () => {
  const r = room();
  const { b, work } = await wakeOnOldBlock(r);
  assert.deepEqual(r.rt.s.sessions[r.alpha.id].keptTurnIds, [], 'its turn isn’t a kept turn');
  work.release();
  await settle(r.rt);
  assert.equal(r.needs()?.itemId, b.id);
});

test('…and through a permission mid-wake and a restart', async () => {
  const r = room();
  const { b } = await wakeOnOldBlock(r);
  const p = r.permission();
  r.setNeed('permission', p.id);
  restart(r);
  assert.equal(r.store.state.sessions[r.alpha.id].needs?.itemId, b.id);
});

test('after a restart, answering the card ahead of a failed reply brings back its Retry, in the failed state', async () => {
  const r = room();
  const { p } = await failedThenWakeWithPermission(r);
  const card = r.hop();
  r.setNeed('hop', card.id);
  r.rt.settlePermission(p.id, 'allowed');
  const rt = restart(r);
  r.declineHop(card, { on: rt });
  const se = r.store.state.sessions[r.alpha.id];
  assert.equal(se.needs?.kind, 'failed');
  assert.equal(se.state, 'failed', 'Retry shows, not a plain needs-you');
});

// #1868: a view request is turn-tied as a tool request is (TURN_TIED), so another agent's wake keeps it, and the
// person moving on clears it.
test('#1868 a view request from the turn before stays the need across another agent’s wake, and moving on clears it', async () => {
  const r = room();
  const card = arrange.post(r.rt, r.t.id, { kind: 'viewask', sessionId: r.alpha.id, handle: 'alpha', turnId: 'turn_last', status: 'open' });
  r.setNeed('viewask', card.id);
  const work = held();
  r.adapter.next.push(work.step);
  r.rt.turnService.run(r.alpha.id, { kind: 'agent', from: '@beta', text: 'Here are the numbers.' }); // not you moving on
  await sleep(5);
  work.release();
  await settle(r.rt);
  assert.equal(r.store.state.sessions[r.alpha.id].needs?.itemId, card.id, 'still the need after the wake');
  r.rt.sendMessage(r.t.id, { text: '@alpha never mind, carry on' });
  await settle(r.rt);
  assert.equal(r.store.state.sessions[r.alpha.id].needs ?? null, null, 'moving on clears it');
});

test('#1868 a view request asked again during another agent’s wake stays its kept turn’s, so Stopping the wake leaves its need', async () => {
  const r = room();
  const card = arrange.post(r.rt, r.t.id, { kind: 'viewask', sessionId: r.alpha.id, handle: 'alpha', turnId: 'turn_last', status: 'open' });
  r.setNeed('viewask', card.id);
  const work = held();
  r.adapter.next.push(async (c) => {
    askToSee(r.rt, r.alpha.id, r.t.id, () => {});
    await work.step(c);
  });
  r.rt.turnService.run(r.alpha.id, { kind: 'agent', from: '@beta', text: 'Can you look at the app?' }); // not you moving on
  await sleep(5);
  assert.equal(r.store.pending.item(r.t.id, card.id).turnId, 'turn_last', 'the card stays its kept turn’s');
  arrange.stopTurn(r.rt, r.alpha.id);
  work.release();
  await until(() => !arrange.exiting(r.rt, r.alpha.id), 'the stopped turn to exit');
  await settle(r.rt);
  assert.equal(r.store.state.sessions[r.alpha.id].needs?.itemId, card.id, 'Stop leaves the kept turn’s need');
});
