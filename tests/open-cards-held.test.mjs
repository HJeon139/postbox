// #2113: the open cards through a held view (designs/508/2113-open-cards.md, C1): while a commit is held,
// store.pending.cards gives the cards as written, from the view's own entries.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markedItemsOf } from '../shared/marked-items.mjs';
import { isCard } from './open-cards-fixture.mjs';
import { heldStore } from './stop-reply-fixture.mjs';

test('#2113 C1 in a held view: the cards as written, with a commit held', async () => {
  const h = await heldStore();
  const store = h.store;
  store.emit('item.add', { threadId: 't1', item: { id: 'it_1', kind: 'hop', status: 'open' } });
  store.emit('item.add', { threadId: 't1', item: { id: 'it_2', kind: 'agent', status: 'done' } });
  store.emit('item.add', { threadId: 't1', item: { id: 'it_3', kind: 'block', valid: true, answered: false, block: { type: 'app' } } });
  await store.flush();
  const ids = () => store.pending.cards('t1').map((/** @type {any} */ x) => x.id);
  assert.deepEqual(ids(), ['it_1']);
  h.hold();
  const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  store.emit('item.patch', { threadId: 't1', id: 'it_1', patch: { status: 'declined' } });
  store.emit('item.patch', { threadId: 't1', id: 'it_2', patch: { status: 'failed' } });
  store.emit('item.patch', { threadId: 't1', id: 'it_3', patch: { block: { type: 'choice' } } });
  assert.deepEqual(ids(), ['it_2', 'it_3'], 'held, as written');
  assert.deepEqual(
    ids(),
    store.pending
      .items('t1')
      .filter(isCard)
      .map((/** @type {any} */ x) => x.id),
  );
  assert.deepEqual(
    markedItemsOf(store.items('t1'), 'cards').map((x) => x.id),
    ['it_1'],
    'not yet published',
  );
  h.release();
  await commit;
  await store.flush();
  assert.deepEqual(ids(), ['it_2', 'it_3']);
});

test('#2113 a held patch of a field that isn’t a key still shows in the held view’s cards: the copy replaces the entry', async () => {
  // A held view copies an entry before its first held patch (store-held.mjs, applyHeld), so the cards it gave before
  // name the old object; a patch such as readAsks' asksRead sets none of the cards' keys.
  const h = await heldStore();
  const store = h.store;
  store.emit('item.add', { threadId: 't1', item: { id: 'it_ask', kind: 'agent', status: 'done', asks: ['pe_1', 'pe_2'], asksRead: [] } });
  await store.flush();
  h.hold();
  const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  // Another thread's held event opens the view, so the cards are read from it before the item's first held patch.
  store.emit('item.add', { threadId: 't1', item: { id: 'it_other', kind: 'user', text: 'Meanwhile.' } });
  assert.deepEqual(store.pending.cards('t1')[0].asksRead, [], 'read once, held, before the item is copied');
  store.emit('item.patch', { threadId: 't1', id: 'it_ask', patch: { asksRead: ['pe_1'] } });
  assert.deepEqual(store.pending.cards('t1')[0].asksRead, ['pe_1'], 'the held patch, as written');
  assert.equal(store.pending.cards('t1')[0], store.pending.item('t1', 'it_ask'), 'the view’s own entry');
  h.release();
  await commit;
  await store.flush();
  assert.deepEqual(store.pending.cards('t1')[0].asksRead, ['pe_1']);
});
