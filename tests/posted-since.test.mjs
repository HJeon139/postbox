// “Posted since” (designs/rooms-at-scale.md, “What an entry is”): the sender’s newer posts in an entry’s thread, named
// on the line a turn is given for it. Derived from the thread’s items when a turn takes the entry, never stored: stored,
// each post patched every waiting entry from its sender, so one agent waking a busy one n times emitted O(n²) bytes of
// public entry.patch frames (#1044).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bus } from '../server/bus.mjs';
import { Delivery } from '../server/delivery.mjs';
import { postedSince } from '../server/posted-since.mjs';
import { Running } from '../server/running.mjs';
import { Store } from '../server/store.mjs';
import { Threads } from '../server/threads.mjs';
import * as arrange from './arrange.mjs';
import { held, settle, setup } from './side-threads-fixture.mjs';

/**
 * Delivery over an in-memory store, with beta busy, so what alpha sends it waits. `sizeOf` is the size of an entry as
 * the budget counts it.
 */
function rig({ sizeOf = (/** @type {any} */ e) => (e.text ?? `[${e.itemId}]`).length } = {}) {
  const store = new Store(null);
  store.emit('thread', { id: 'th_c', members: [] });
  store.emit('thread', { id: 'th_topic', members: [] });
  for (const [id, handle] of [
    ['se_a', 'alpha'],
    ['se_b', 'beta'],
  ])
    store.emit('session', { id, handle, personaId: `p_${handle}`, threadId: 'th_c', state: 'idle' });
  const running = new Running();
  running.begin({ sessionId: 'se_b' });
  const bus = new Bus();
  const threads = new Threads({ store, bus });
  const delivery = new Delivery({ store, bus, running, chainHeld: () => false, sizeOf });
  /** Posts an item, an agent’s finished message from alpha unless `item` says otherwise. */
  const post = (/** @type {string} */ id, /** @type {any} */ item = {}, threadId = 'th_c') =>
    threads.addItem(threadId, { id, kind: 'agent', handle: 'alpha', text: id, status: 'done', ...item });
  /** Alpha’s message `itemId` mentions beta: its entry in beta’s inbox. */
  const mention = (/** @type {string} */ itemId, threadId = 'th_c') => delivery.send({ sessionId: 'se_b', threadId, source: 'mention', itemId, from: 'alpha' });
  return { store, running, delivery, threads, post, mention };
}

/** What a turn that takes beta’s entries is given as posted since, by entry item. @param {Delivery} delivery */
const takenSince = (delivery, turnId = 'turn_b') => delivery.take('se_b', turnId).map((e) => [e.itemId, e.postedSince]);

test('a take names the sender’s later finished posts in the entry’s thread, in order, and no one else’s', () => {
  const { post, mention, delivery } = rig();
  post('it_0');
  post('it_1');
  mention('it_1');
  post('it_2');
  post('it_3', {}, 'th_topic');
  post('it_4', { handle: 'gamma' });
  post('it_5', { kind: 'block' });
  post('it_6', { status: 'streaming' });
  post('it_7', { kind: 'agent', handle: undefined });
  post('it_8', { status: 'failed' });
  assert.deepEqual(takenSince(delivery), [['it_1', ['it_2', 'it_8']]]);
});

test('a later part of the turn that wrote the entry’s message isn’t named, and a later turn’s is (#374)', () => {
  const { post, mention, delivery } = rig();
  post('it_1', { turnId: 'turn_a' });
  mention('it_1');
  post('it_2', { turnId: 'turn_a' });
  post('it_3', { turnId: 'turn_c' });
  assert.deepEqual(takenSince(delivery), [['it_1', ['it_3']]]);
});

test('a reply of the turn whose wake message the entry is isn’t named, but that turn’s other wake messages are', () => {
  // A wake’s message carries the turn that sent it as fromTurnId and no turnId (side-threads.mjs), so only a reply of
  // that turn, which carries turnId, is a later part of the same post.
  const { post, mention, delivery } = rig();
  post('it_1', { fromTurnId: 'turn_a' });
  mention('it_1');
  post('it_2', { turnId: 'turn_a' });
  post('it_3', { fromTurnId: 'turn_a' });
  assert.deepEqual(takenSince(delivery), [['it_1', ['it_3']]]);
});

test('each of several waiting entries names only the sender’s posts after its own message', () => {
  const { post, mention, delivery } = rig();
  for (const id of ['it_1', 'it_2', 'it_3']) {
    post(id);
    mention(id);
  }
  assert.deepEqual(takenSince(delivery), [
    ['it_1', ['it_2', 'it_3']],
    ['it_2', ['it_3']],
    ['it_3', []],
  ]);
});

test('a resend names every finished post since the entry’s message, those made while its lost turn held it too', () => {
  // The stored list grew only while the entry waited, so it missed what the sender posted during the lost turn, which
  // the agent never read either. Derived, the resend names those too.
  const { post, mention, delivery } = rig();
  post('it_1');
  mention('it_1');
  post('it_2');
  delivery.take('se_b', 'turn_b');
  post('it_5');
  post('it_6', { status: 'streaming' });
  delivery.turnFailed({ sessionId: 'se_b', turnId: 'turn_b', lost: true });
  post('it_9');
  assert.deepEqual(takenSince(delivery, 'turn_b2'), [['it_1', ['it_2', 'it_5', 'it_9']]]);
});

test('an entry the person’s Retry reopened names the sender’s posts since its message when it’s taken again', () => {
  const { post, mention, delivery } = rig();
  post('it_1');
  mention('it_1');
  delivery.take('se_b', 'turn_b');
  delivery.turnFailed({ sessionId: 'se_b', turnId: 'turn_b', lost: false });
  post('it_2');
  delivery.retry('turn_b', []);
  post('it_3');
  assert.deepEqual(takenSince(delivery, 'turn_b2'), [['it_1', ['it_2', 'it_3']]]);
});

test('a review names the reviewer’s posts made after it, not those between the reviewed block and the review', () => {
  // A review’s item is the block it reviews, gamma’s here, posted long before alpha reviewed it (review-comments.mjs).
  const { post, delivery } = rig();
  post('it_block', { kind: 'block', handle: 'gamma', at: 1 });
  post('it_2', { at: 2 });
  delivery.send({ sessionId: 'se_b', threadId: 'th_c', source: 'review', itemId: 'it_block', from: 'alpha', message: { kind: 'event', event: {} }, at: 5 });
  post('it_3', { at: 9 });
  assert.deepEqual(
    delivery.take('se_b', 'turn_b').map((e) => e.postedSince),
    [['it_3']],
  );
});

test('what a take gives a turn stays as it was then: the sender’s next post isn’t added to it', () => {
  const { post, mention, delivery } = rig();
  post('it_1');
  mention('it_1');
  post('it_2');
  const [taken] = delivery.take('se_b', 'turn_b');
  post('it_3');
  assert.deepEqual(taken.postedSince, ['it_2']);
});

test('an entry with no item of its own names the sender’s posts made after it arrived', () => {
  const { store, post, delivery } = rig();
  post('it_0', { at: 1 });
  delivery.send({ sessionId: 'se_b', threadId: 'th_c', source: 'mention', text: 'kept from an old queue', from: 'alpha', at: 5 });
  post('it_2', { at: 9 });
  assert.deepEqual(takenSince(delivery), [[undefined, ['it_2']]]);
  assert.equal(Object.hasOwn(store.state.inbox.se_b[0], 'postedSince'), false);
});

test('an older entry retains its saved list and adds posts finalized since upgrade', () => {
  const { store, post, delivery } = rig();
  post('it_1');
  const entry = { id: 'en_old', sessionId: 'se_b', threadId: 'th_c', source: 'mention', itemId: 'it_1', from: 'alpha' };
  store.emit('entry.add', { sessionId: 'se_b', entry: { ...entry, at: 1, seq: 0, state: 'waiting', takenBy: null, resend: false, postedSince: ['it_gone'] } });
  post('it_2');
  assert.deepEqual(takenSince(delivery), [['it_1', ['it_gone', 'it_2']]]);
});

test('the budget counts the posted-since note each entry is given', () => {
  // An entry’s size is its line as the turn gives it (runtime.mjs’s sizeOf), the note included.
  const { post, mention, delivery } = rig({ sizeOf: (e) => 1 + 100 * (e.postedSince?.length ?? 0) });
  for (const id of ['it_1', 'it_2', 'it_3']) {
    post(id);
    mention(id);
  }
  assert.deepEqual(
    delivery.take('se_b', 'turn_b', 250).map((e) => e.itemId),
    ['it_1'],
    'the lead is 201 and the next 101, past the budget of 250',
  );
});

test('Send now gives the one entry it takes with the sender’s posts since', () => {
  const { post, mention, delivery } = rig();
  post('it_1');
  const e = mention('it_1');
  post('it_2');
  assert.deepEqual(delivery.takeOne('se_b', e.id, 'turn_b')?.postedSince, ['it_2']);
});

test('one agent’s wakes of a busy agent patch no waiting entry, so what they emit grows with their number, not its square (#1044)', () => {
  const { rt, store, adapter, t, alpha, beta } = setup();
  const busy = held();
  adapter.next.push(busy.step);
  rt.sendMessage(t.id, { text: '@beta start' });
  let patches = 0;
  const off = store.subscribe((ev) => {
    if (ev.type === 'entry.patch') patches++;
  });
  for (let i = 0; i < 30; i++) arrange.wake(rt, alpha.id, 'beta', `Wake ${i}`);
  off();
  assert.equal(arrange.waitingEntries(rt, beta.id).length, 30);
  assert.equal(patches, 0, 'no entry.patch while beta is busy');
  busy.release();
});

test('the turn that takes a waiting mention names the sender’s posts before it started, not after', async () => {
  const { rt, adapter, t, alpha, beta } = setup();
  const busy = held();
  const second = held();
  adapter.next.push(busy.step, second.step);
  rt.sendMessage(t.id, { text: '@beta start' });
  rt.agentWake(alpha.id, 'beta', 'Please check it.');
  const before = arrange.post(rt, t.id, { kind: 'agent', sessionId: alpha.id, handle: 'alpha', text: 'I already resolved it.', status: 'done' });
  busy.release();
  for (let i = 0; i < 200 && adapter.calls.filter((c) => c.sessionId === beta.id).length < 2; i++) await new Promise((r) => setTimeout(r, 5));
  arrange.post(rt, t.id, { kind: 'agent', sessionId: alpha.id, handle: 'alpha', text: 'And one more thing.', status: 'done' });
  second.release();
  await settle(rt);
  const calls = adapter.calls.filter((call) => call.sessionId === beta.id);
  assert.equal(calls.length, 2, 'one initial turn and one with the mention');
  assert.equal(calls[1].parts[0].text, `Please check it.\n(The same sender posted since: [${before.id}])`);
});

test('Allow starts posted-since counting when the mention enters the inbox', async () => {
  const { rt, store, adapter, t, alpha, c } = setup();
  const post = (text) => arrange.post(rt, t.id, { kind: 'agent', sessionId: alpha.id, handle: 'alpha', text, status: 'done' });
  const original = post('@gamma Check the numbers.');
  assert.equal(rt.agentWake(alpha.id, 'gamma', original.text, { itemId: original.id }).waiting, true);
  const card = store.items(t.id).find((item) => item.kind === 'hop' && item.status === 'open');
  post('Written before Allow.');
  const busy = held();
  adapter.next.push(busy.step);
  rt.ensureSession(t.id, c.id);
  rt.sendMessage(t.id, { text: '@gamma start' });
  rt.resolveHop(t.id, card.id, true);
  const after = post('Written after Allow.');
  busy.release();
  await settle(rt);
  const received = adapter.calls.filter((call) => call.handle === 'gamma');
  assert.equal(received.length, 2);
  assert.equal(received[1].parts[0].text, `@gamma Check the numbers.\n(The same sender posted since: [${after.id}])`);
});

test('a reply already streaming when a review arrives is named when it finishes', () => {
  const { post, delivery, store } = rig();
  post('it_block', { kind: 'block', handle: 'beta', at: 1 });
  post('it_stream', { status: 'streaming', at: 2 });
  delivery.send({ sessionId: 'se_b', threadId: 'th_c', source: 'review', itemId: 'it_block', from: 'alpha', at: 3 });
  post('it_final', { at: 4 });
  new Threads({ store, bus: new Bus() }).patchItem('th_c', 'it_stream', { status: 'done' });
  assert.deepEqual(takenSince(delivery), [['it_block', ['it_final', 'it_stream']]]);
});

test('taking later entries in a long thread never reads the whole item list again', () => {
  const { store, post, mention, delivery } = rig();
  for (let i = 0; i < 10_000; i++) post(`it_history_${i}`, { handle: 'gamma' });
  post('it_first');
  mention('it_first');
  delivery.take('se_b', 'turn_first');

  const items = store.pending.items;
  let reads = 0;
  store.pending.items = (threadId) => {
    reads++;
    return items(threadId);
  };

  for (const id of ['it_second', 'it_third', 'it_fourth']) {
    post(id);
    mention(id);
  }
  post('it_new');
  assert.deepEqual(takenSince(delivery), [
    ['it_second', ['it_third', 'it_fourth', 'it_new']],
    ['it_third', ['it_fourth', 'it_new']],
    ['it_fourth', ['it_new']],
  ]);
  assert.equal(reads, 0, 'a warm take must not read the complete thread for each entry');
});

test('moving a post rebuilds its index without changing finalization order', () => {
  const { threads, store, post, mention } = rig();
  post('it_original');
  const entry = mention('it_original');
  post('it_middle');
  post('it_last');
  assert.deepEqual(postedSince(store, entry), ['it_middle', 'it_last']);

  const items = store.pending.items;
  let rebuilt = false;
  store.pending.items = (threadId) => {
    rebuilt = true;
    return items(threadId);
  };
  assert.equal(threads.bringForward('th_c', 'it_middle', { what: 'block', title: 'Moved' }), true);
  rebuilt = false; // ignore the move’s own read
  assert.deepEqual(postedSince(store, entry), ['it_middle', 'it_last']);
  assert.equal(rebuilt, true, 'the next read rebuilds the moved thread’s index');
});

test('erasing an indexed thread discards its finalized posts', () => {
  const { store, post, mention } = rig();
  post('it_original');
  const entry = mention('it_original');
  post('it_later');
  assert.deepEqual(postedSince(store, entry), ['it_later']);
  store.emit('remove', { kind: 'thread', id: 'th_c' });
  assert.deepEqual(postedSince(store, entry), []);
});
