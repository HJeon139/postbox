// Delivery reads behind a held commit (#796’s class, #1292): an entry written while a commit is held is in the pending
// state, not the published one, and every read that decides a write finds it there (server/store-held.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bus } from '../server/bus.mjs';
import { Delivery } from '../server/delivery.mjs';
import { postedSince } from '../server/posted-since.mjs';
import { Running } from '../server/running.mjs';
import { Threads } from '../server/threads.mjs';
import { heldStore } from './stop-reply-fixture.mjs';

/** A mention from alpha to beta in the conversation. */
const mention = (itemId) => ({ sessionId: 'se_b', threadId: 'th_c', source: 'mention', itemId, from: 'alpha' });

async function takeBehindCommit(warm) {
  const h = await heldStore();
  const { store } = h;
  store.emit('session', { id: 'se_b', handle: 'beta', personaId: 'p_beta', threadId: 'th_c', state: 'idle' });
  const running = new Running();
  running.begin({ sessionId: 'se_b' });
  const delivery = new Delivery({ store, bus: new Bus(), running, chainHeld: () => false, sizeOf: () => 0 });
  if (warm) assert.deepEqual(postedSince(store, mention('it_1')), []);
  await store.flush();
  h.hold();
  const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  const threads = new Threads({ store, bus: new Bus() });
  const post = (/** @type {string} */ id) => threads.addItem('th_c', { id, kind: 'agent', handle: 'alpha', text: id, status: 'done' });
  post('it_1');
  delivery.send(mention('it_1'));
  post('it_2');
  assert.equal(store.state.inbox.se_b, undefined, 'held: nothing published yet');
  assert.deepEqual(
    delivery.entriesFrom('it_1').map((e) => e.state),
    ['waiting'],
  );
  assert.deepEqual(
    delivery.take('se_b', 'turn_b').map((e) => e.postedSince),
    [['it_2']],
  );
  h.release();
  await commit;
  await store.flush();
  assert.equal(Object.hasOwn(store.state.inbox.se_b[0], 'postedSince'), false, 'derived, never stored (#1044)');
  await store.close();
}

test('an inbox’s first held entry is found and names a post held behind the same commit (#796’s class)', () => takeBehindCommit(false));
test('an already indexed thread includes later posts held behind a commit', () => takeBehindCommit(true));
