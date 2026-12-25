// The record of what a read asked for of an earlier revision’s pictures (#2731; server/review-picture-record.mjs, the
// record’s past): what settles it, what keeps it, and what a turn that carries it tells apart by revision.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapHeld, picturesForgotten } from '../server/review-picture-record.mjs';
import { recordOf, revisedRoom } from './review-pictures-revised-room.mjs';

/** A backend that opens only the files its turn named at its start. */
const FILES = { promptImages: 'files', images: false };

test('#2731 a command’s turn carries none of what a read asked for of an earlier revision', async () => {
  const { picturesDue } = await import('../server/review-pictures.mjs');
  const f = await revisedRoom(FILES);
  const id = f.item().id;
  f.rt.sessions.update(f.sb.id, (/** @type {any} */ s) => ({
    reviewPictures: { [id]: { ...s.reviewPictures[id], past: { revision: 1, names: ['chart.png'], wakes: 0, at: 1 } } },
  }));
  const se = f.rt.s.sessions[f.sb.id];
  assert.equal(picturesDue(f.rt, se, {}, { kind: 'user', text: 'Go.' }, 'h1'), true, 'a message’s turn has them to carry');
  assert.equal(picturesDue(f.rt, se, {}, { kind: 'user', text: '/compact', slash: true }, 'h1'), false, 'a command’s has none');
});

test('#2731 what a turn took of an earlier revision settles only its own ask, and only what reached the agent', async () => {
  const { pastSettled } = await import('../server/review-picture-record.mjs');
  const f = await revisedRoom(FILES);
  const id = f.item().id;
  const asked = (/** @type {number} */ revision) =>
    f.rt.sessions.update(f.sb.id, (/** @type {any} */ s) => ({
      reviewPictures: { [id]: { ...s.reviewPictures[id], past: { revision, names: ['chart.png', 'old.png'], wakes: 1, at: 1 } } },
    }));
  const took = { itemId: id, revision: 1, carried: ['chart.png'], omitted: [], asked: true, past: true };
  const settle = (/** @type {any} */ turn) => pastSettled(f.rt, f.sb.id, { id: 'tn_1', picturesPast: [took], ...turn }, f.rt.store.pending.session(f.sb.id));
  // Another earlier revision was asked for since: this turn’s isn’t that ask.
  asked(2);
  settle({});
  assert.deepEqual(recordOf(f, f.sb).past.names, ['chart.png', 'old.png']);
  // Its transport found the file gone as it sent it: it didn’t come.
  asked(1);
  settle({ picturesOut: [{ taken: [took], missing: [{ itemId: id, name: 'chart.png', revision: 1 }] }] });
  assert.deepEqual(recordOf(f, f.sb).past.names, ['chart.png', 'old.png']);
  // A host turn that may still be attached settles nothing yet.
  f.rt.sessions.update(f.sb.id, () => ({ remoteTurn: { state: 'running', rtTurn: 'tn_1' } }));
  settle({ remote: { hostId: 'h1' } });
  assert.deepEqual(recordOf(f, f.sb).past.names, ['chart.png', 'old.png']);
  f.rt.sessions.update(f.sb.id, () => ({ remoteTurn: null }));
  // It reached its agent: what it carried is no longer asked for, and the rest still is.
  settle({});
  assert.deepEqual(recordOf(f, f.sb).past.names, ['old.png']);
});

test('#2731 a record that only asks for an earlier revision, or only keeps what was had before, isn’t dropped or forgotten', async () => {
  const past = { revision: 1, names: ['chart.png'], wakes: 0, at: 1 };
  const held = [{ turn: 't1', carried: [] }];
  const records = /** @type {any} */ ({
    asks: { revision: 2, scope: 's', names: [], held, past },
    had: { revision: 2, scope: 's', names: [], held, before: { names: ['chart.png'] } },
    empty: { revision: 2, scope: 's', names: [], held },
  });
  assert.deepEqual(Object.keys(mapHeld(records, () => null, { drop: true })), ['asks', 'had'], 'only the one that holds nothing at all goes');
  const f = await revisedRoom(FILES);
  f.rt.sessions.update(f.sb.id, (/** @type {any} */ s) => ({ reviewPictures: { [f.item().id]: { ...s.reviewPictures[f.item().id], past } } }));
  picturesForgotten(f.rt, f.sb.id, undefined);
  assert.deepEqual(recordOf(f, f.sb), { revision: 2, scope: recordOf(f, f.sb).scope, names: [], past }, 'a conversation started over still owes the ask');
});

test('#2731 a picture the transport found gone is told by its revision: the same name at the other revision still came', async () => {
  const { missed, picturesNote } = await import('../server/adapters/turn-pictures.mjs');
  const { missingOf } = await import('../server/review-picture-record.mjs');
  const at = (/** @type {number} */ revision) => ({ name: 'chart.png', itemId: 'it_1', blockId: 'viz', handle: 'alpha', revision, path: `/p/${revision}.png` });
  const taken = [
    { itemId: 'it_1', revision: 2, carried: ['chart.png'], omitted: [] },
    { itemId: 'it_1', revision: 1, carried: ['chart.png'], omitted: [], asked: true, past: true },
  ];
  const batch = { as: 'files', given: [at(2), at(1)], left: [], taken };
  missed(batch, at(1));
  const said = picturesNote({ pictures: batch }, (/** @type {any} */ a) => a.path);
  assert.match(said, /The pictures of revision 2 of review it_1, which you’re asked to review come with this message: chart\.png\./);
  assert.match(said, /None of the pictures of revision 1 of review it_1 that your read_message asked for came with this message\./);
  const turn = { picturesOut: [batch] };
  assert.deepEqual([...missingOf(turn)], [], 'revision 2’s was delivered');
  assert.deepEqual([...missingOf(turn, { past: true })], ['it_1\nchart.png']);
});
