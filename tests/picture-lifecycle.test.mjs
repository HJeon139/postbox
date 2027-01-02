// The one owner of a review picture record’s lifecycle (#2627, server/review-picture-lifecycle.mjs): each place that
// used to call a step raises a signal, and the owner’s listener takes the step. One test per signal, each driven
// from the place that raises it where a test can reach that place, and each fails with its listener removed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { interrupted } from '../server/remote/turns-resume.mjs';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { backOrSettled, saveBackendState, takenBack } from '../server/store-outage.mjs';
import * as arrange from './arrange.mjs';

const REVIEW = 'it_review';
/** A turn’s held entry: it carried a.png of revision 1. @param {string} turn */
const held = (turn) => ({ turn, carried: ['a.png'] });

/**
 * A runtime with one agent whose turns end at once. during: what its next turn does before it replies, given its turn id.
 * @returns {any}
 */
function room() {
  const store = new Store(null);
  /** @type {{ during: ((turnId: string) => void) | null }} */
  const next = { during: null };
  const adapter = {
    name: 'mock',
    async folderFor() {
      return null;
    },
    async deliver(/** @type {any} */ se, /** @type {any} */ _message, /** @type {any} */ ctx) {
      next.during?.(/** @type {any} */ (arrange.liveTurn(rt, se.id)).id);
      ctx.text('Done.');
    },
  };
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(adapter),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const p = rt.createPersona({ handle: 'developer' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  const se = arrange.agentIn(rt, t.id);
  /** The session’s records as held writes leave them. */
  const records = () => rt.store.pending.session(se.id).reviewPictures ?? {};
  /** Writes the review’s record. @param {Record<string, any>} r */
  const put = (r) => arrange.setSession(rt, se.id, { reviewPictures: { [REVIEW]: { revision: 1, scope: 'mock@', names: [], ...r } } });
  /** The signals raised, in order, of those named. @param {string[]} names */
  const heard = (names) => {
    /** @type {string[]} */
    const order = [];
    for (const name of names) rt.bus.on(name, () => order.push(name));
    return order;
  };
  const turn = async (/** @type {string} */ text) => {
    rt.sendMessage(t.id, { text });
    for (let i = 0; i < 200 && (arrange.liveTurns(rt) || arrange.exitingTurns(rt)); i++) await new Promise((r) => setTimeout(r, 5));
  };
  return { rt, se, t, next, records, put, heard, turn };
}

/** A follow-up entry for the review’s pictures at revision 1, waiting. @param {any} r */
const followUp = (r) =>
  r.rt.delivery.send(
    {
      sessionId: r.se.id,
      threadId: r.t.id,
      source: 'check',
      text: 'The pictures you asked for',
      message: { kind: 'notice', text: 'x' },
      retryId: `review-pictures ${REVIEW} 1 1`,
    },
    { wake: false },
  );

test('turn.reached: a turn that reached its agent settles what it carried as it ends, between turn.settled and turn.replied', async () => {
  const r = room();
  r.next.during = (/** @type {string} */ id) => r.put({ held: [held(id)] });
  const order = r.heard(['turn.settled', 'turn.reached', 'turn.replied']);
  await r.turn('Review it.');
  assert.deepEqual(order, ['turn.settled', 'turn.reached', 'turn.replied']);
  const record = r.records()[REVIEW];
  assert.deepEqual(record.names, ['a.png'], 'what it carried reached its agent');
  assert.equal(record.held, undefined, 'and the turn holds nothing now');
});

test('turn.reached, stopped: a turn stopped after it reached its agent settles what it carried, and queues no turn for what’s still owed', () => {
  const r = room();
  r.put({ held: [{ ...held('t1'), asked: true }], ask: { names: ['a.png', 'b.png'], wakes: 0, at: 1 } });
  backOrSettled(r.rt, r.se.id, { id: 't1', sessionId: r.se.id, first: 'it_reply' });
  const record = r.records()[REVIEW];
  assert.deepEqual(record.names, ['a.png']);
  assert.deepEqual(record.ask.names, ['b.png'], 'b.png is still owed');
  assert.deepEqual(arrange.waitingEntries(r.rt, r.se.id), [], 'a Stop starts no turn for it');
});

test('turn.unreached: a turn that never reached its agent gives back what it carried', () => {
  const r = room();
  r.put({ held: [held('t1')] });
  takenBack(r.rt, r.se.id, { id: 't1', sessionId: r.se.id });
  assert.equal(r.records()[REVIEW], undefined, 'the record held only that turn’s pictures, so it goes, and they are due again');
});

test('conversation.restarted: a backend that starts its conversation over forgets the pictures its agent had', () => {
  const r = room();
  arrange.setSession(r.rt, r.se.id, { backendState: { claudeSessionId: 'old' } });
  r.put({ names: ['a.png'] });
  saveBackendState(r.rt, r.se.id, { claudeSessionId: 'old' });
  assert.deepEqual(r.records()[REVIEW].names, ['a.png'], 'the same conversation keeps them');
  saveBackendState(r.rt, r.se.id, { claudeSessionId: 'new' });
  assert.equal(r.records()[REVIEW], undefined, 'a new one has none of them');
});

test('remote.sent: a host turn’s files are ready, and what its transport found gone is written on what it holds', () => {
  const r = room();
  r.put({ held: [held('t1')] });
  const turn = { id: 't1', sessionId: r.se.id, picturesOut: [{ missing: [{ itemId: REVIEW, name: 'a.png', revision: 1 }] }] };
  r.rt.bus.emit('remote.sent', { sessionId: r.se.id, turn });
  assert.deepEqual(r.records()[REVIEW].held[0].gone, ['a.png']);
});

test('remote.reattached: a host turn attached again after a restart holds what the turn it continues held', () => {
  const r = room();
  r.put({ held: [held('t_before')] });
  r.rt.bus.emit('remote.reattached', { sessionId: r.se.id, from: 't_before', to: 't_after' });
  assert.equal(r.records()[REVIEW].held[0].turn, 't_after');
});

test('remote.abandoned: a host turn Postbox gave up attaching lets go of what it held', () => {
  const r = room();
  arrange.setSession(r.rt, r.se.id, { remoteTurn: { hostId: 'h1', rtTurn: 't1', state: 'lost' } });
  r.put({ held: [held('t1')] });
  interrupted(r.rt.remote, r.se.id, 'the host didn’t come back');
  assert.equal(r.records()[REVIEW], undefined);
});

test('review.revised: a review’s new revision starts its readers’ records over, and tells one whose ask won’t come', () => {
  const r = room();
  r.put({ names: ['a.png'], ask: { names: ['b.png'], wakes: 0, at: 1 } });
  r.rt.bus.emit('review.revised', { itemId: REVIEW, revision: 2 });
  const record = r.records()[REVIEW];
  assert.equal(record.revision, 2);
  assert.deepEqual(record.names, []);
  assert.match(r.rt.delivery.inbox(r.se.id).at(-1).text, /changed to revision 2, so the pictures of revision 1 your read_message asked for won’t come: b\.png/);
});

test('restart.interrupted: a restart drops what a turn it cut off held', () => {
  const r = room();
  r.put({ held: [held('t_cut_off')] });
  const order = r.heard(['restart.interrupted']);
  settleInterrupted(r.rt);
  assert.deepEqual(order, ['restart.interrupted']);
  assert.equal(r.records()[REVIEW], undefined);
});

test('inbox.settling: Delivery stops a follow-up no ask owes before it wakes the agent', () => {
  const r = room();
  r.put({ names: ['a.png'] });
  const entry = followUp(r);
  assert.equal(entry.state, 'waiting');
  const order = r.heard(['inbox.settling', 'entry.waiting', 'entry.held']);
  r.rt.delivery.wake(r.se.id);
  assert.equal(order[0], 'inbox.settling', 'before the agent is woken or held');
  assert.equal(r.rt.delivery.inbox(r.se.id).find((/** @type {any} */ e) => e.id === entry.id).state, 'stopped');
});

test('the gate still holds the steps that waited for writes: each runs once the store can be written, in the order raised', () => {
  const r = room();
  arrange.setSession(r.rt, r.se.id, { backendState: { claudeSessionId: 'old' } });
  r.put({ names: ['a.png'], held: [held('t_back'), held('t_reached')] });
  const before = r.records()[REVIEW];
  Object.defineProperty(r.rt.store, 'writable', { get: () => false, configurable: true });
  try {
    takenBack(r.rt, r.se.id, { id: 't_back', sessionId: r.se.id });
    backOrSettled(r.rt, r.se.id, { id: 't_reached', sessionId: r.se.id, first: 'it_reply' });
    saveBackendState(r.rt, r.se.id, { claudeSessionId: 'new' });
    assert.deepEqual(r.records()[REVIEW], before, 'nothing is written while the store can’t be');
  } finally {
    delete r.rt.store.writable;
  }
  for (const fn of r.rt.storeWait.splice(0)) fn();
  // Given back, then settled, then forgotten, so the new conversation holds none of them.
  assert.equal(r.records()[REVIEW], undefined);
});
