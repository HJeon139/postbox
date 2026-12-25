// #2581, round 13, the code-quality review’s P2 5: a turn that carries the pictures of several reviews notes what it
// holds of them all in one session write, not one a review.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withTurnPictures } from '../server/review-pictures.mjs';
import * as arrange from './arrange.mjs';
import { png } from './png.mjs';
import { room } from './review-pictures-room.mjs';

test('#2581 a turn carrying three reviews’ pictures notes them in one session write', async () => {
  // Three reviews, one picture each, that wait on beta; its record is cleared, so one turn owes all three.
  const f = await room({ 'a.png': png(40, 30), 'b.png': png(30, 20), 'c.png': png(20, 10) }, undefined, { perReview: 1 });
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  let writes = 0;
  const update = f.rt.sessions.update.bind(f.rt.sessions);
  f.rt.sessions.update = (/** @type {string} */ id, /** @type {any} */ patch) => {
    if (id === f.sb.id) writes++;
    return update(id, patch);
  };
  const turn = { id: 'tu_batch', threadId: f.t.id };
  const out = await withTurnPictures(
    f.rt,
    f.rt.s.sessions[f.sb.id],
    turn,
    { kind: 'user', text: 'Go.' },
    { pathOf: () => null, readFiles: [] },
    {
      adapter: { capabilities: { promptImages: 'parts', images: true } },
      hostId: null,
    },
  );
  f.rt.sessions.update = update;
  assert.equal(out.pictures.taken.length, 3, 'the batch takes all three');
  assert.equal(writes, 1, 'in one session write');
  const records = Object.values(f.rt.store.pending.session(f.sb.id).reviewPictures ?? {});
  assert.equal(records.filter((/** @type {any} */ r) => r.held?.some((/** @type {any} */ h) => h.turn === 'tu_batch')).length, 3, 'each held by the turn');
});
