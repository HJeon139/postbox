// #2581, round 13: a turn start reads only a conversation’s open reviews (openReviewsIn), and the reviews a read asked
// pictures of from the session’s own record of its asks (reviewAt), so an ask of a review closed since still carries
// its pictures, and a closed review nobody asked of costs nothing.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { room } from './review-pictures-room.mjs';

test('#2581 an ask of a review closed since is found from the session’s record, and its next turn carries the pictures', async () => {
  // gamma shows the review, which requires beta; alpha, not asked, has an open ask of its pictures, as a read leaves.
  const f = await room(undefined, undefined, { author: 'gamma' });
  const it = f.item();
  arrange.setSession(f.rt, f.sa.id, {
    reviewPictures: { [it.id]: { revision: 1, scope: 'mock@', names: [], ask: { names: ['chart.png'], wakes: 0, at: Date.now() } } },
  });
  arrange.setItem(f.rt, f.t.id, it.id, { closed: { by: 'agent', handle: 'gamma', reason: 'Done.', at: Date.now() } });
  assert.equal(f.rt.store.pending.openReviews(f.t.id).length, 0, 'the index holds no closed review');
  await f.during('alpha');
  const turn = f.turnsOf('alpha').at(-1);
  assert.deepEqual(
    (turn.message.pictures?.given ?? []).map((/** @type {any} */ p) => p.name),
    ['chart.png'],
  );
});

test('#2581 a closed review nobody asked of carries nothing, though its reviewer had never got its pictures', async () => {
  const f = await room(undefined, undefined, { author: 'gamma' });
  arrange.setItem(f.rt, f.t.id, f.item().id, { closed: { by: 'agent', handle: 'gamma', reason: 'Done.', at: Date.now() } });
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  await f.during('beta');
  assert.equal(f.turnsOf('beta').at(-1).message.pictures, undefined);
});
