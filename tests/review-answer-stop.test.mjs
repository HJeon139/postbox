// #2215: a Stop loses nothing the person did on a review (entry-groups.mjs, onReview): each send, a correction, a resolve
// and a Dismiss wait for the author's next turn. An answer to any other block ends with the Stop, as it did.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { room } from './review-answer-fixture.mjs';

test('#2215 a Stop loses nothing the person did in a review: each send, a correction and a resolve reach the author', async () => {
  const s = await room();
  await s.busy();
  await s.send([{ line: 3, text: 'First send.' }], 'request_changes');
  await s.status('critic-1', 'resolved');
  await s.send([{ line: 4, text: 'Second send.' }]);
  await s.rt.act(s.t.id, s.item().id, '@correct', { threadId: 'you-1-2', text: 'Second send, put right.' });
  s.rt.stop(s.mine.id, { by: 'you' });
  await s.release();
  s.rt.sendMessage(s.t.id, { text: '@researcher carry on' });
  await s.settle();
  const said = s.said().join('\n');
  for (const what of [/First send\./, /Second send\./, /Second send, put right\./, /The person resolved critic-1 on your review/]) assert.match(said, what);
  assert.equal(s.rt.delivery.waiting(s.mine.id).length, 0);
});

test('#2215 after a send, a Dismiss and a Stop, the author hears both, not the send alone', async () => {
  const s = await room();
  await s.busy();
  await s.send([{ line: 3, text: 'Before I go.' }]);
  await s.rt.act(s.t.id, s.item().id, 'dismiss', {}, s.item().revision ?? 1);
  s.rt.stop(s.mine.id, { by: 'you' });
  await s.release();
  // Stopped, its next turn has both, the send first, and only then is the answer read.
  const said = s.said().at(-1) ?? '';
  assert.match(said, /: submit\n.*Before I go\..*: dismiss\n/s);
  assert.equal(s.item().answer.read, true);
  assert.ok(s.item().closed);
});

test('#2215 a Stop still ends the answer to a block that isn’t a review, as before', async () => {
  const s = await room();
  const choice = { id: 'pick', type: 'choice', version: 1, prompt: 'Which?', fallback: 'x', options: [{ id: 'a', label: 'A' }] };
  assert.equal(s.rt.toolsFor(s.mine.id).show_block({ block: choice }).ok, true);
  await s.busy();
  const { id } = s.rt.store.items(s.t.id).find((/** @type {any} */ i) => i.block?.id === 'pick');
  await s.rt.act(s.t.id, id, 'dismiss', {}, 1);
  s.rt.stop(s.mine.id, { by: 'you' });
  assert.equal(s.rt.delivery.inbox(s.mine.id).find((/** @type {any} */ e) => e.itemId === id)?.state, 'stopped');
  await s.release();
});
