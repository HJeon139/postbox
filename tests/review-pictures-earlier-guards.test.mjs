// Guards of a read of an earlier revision’s pictures that no other test holds (#2731; designs/architecture/
// review-pictures.md, “Earlier revisions”).

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { withReviewPictures } from '../server/review-picture-reads.mjs';
import { png } from './png.mjs';
import { FIRST, OLD, recordOf, revisedRoom, SECOND, sha, textOf } from './review-pictures-revised-room.mjs';
import { imageParts, room } from './review-pictures-room.mjs';

/** A backend that opens only the files its turn named at its start, so a read of an earlier revision’s picture asks. */
const FILES = { promptImages: 'files', images: false };

/** A read_message in a turn of se’s. @param {any} f @param {string} handle @param {any} se @param {any} args */
const readIn = (f, handle, se, args) =>
  f.during(handle, async (/** @type {any} */ c) => {
    const out = await f.mcp(c, se, 'read_message', args);
    c.text('Read.');
    return out;
  });

test('#2731 a null version reads the current revision, with its pictures', async () => {
  const f = await revisedRoom();
  const out = await readIn(f, 'alpha', f.sa, { id: 'viz', version: null, pictures: ['chart.png'] });
  assert.deepEqual(
    imageParts(out).map((/** @type {any} */ p) => sha(Buffer.from(p.data, 'base64'))),
    [sha(SECOND)],
  );
  assert.doesNotMatch(textOf(out), /so that version gives no pictures/);
});

test('#2731 a read of a message that isn’t a review answers as it did with version, and with pictures on a later page', async () => {
  const f = await revisedRoom();
  const se = f.rt.s.sessions[f.sb.id];
  const message = f.rt.store.items(f.t.id).find((/** @type {any} */ i) => i.kind !== 'block');
  for (const args of [
    { id: message.id, version: 1 },
    { id: message.id, from: 1, pictures: ['chart.png'] },
  ]) {
    const plain = f.rt.memory.readMessage(se, args);
    assert.deepEqual(await withReviewPictures(f.rt, se, null, args, plain), await plain);
  }
});

test('#2731 its author’s named read of an earlier revision, where a read asks, asks for none and starts no turn', async () => {
  const f = await revisedRoom(FILES);
  const before = f.turnsOf('alpha').length;
  const out = await readIn(f, 'alpha', f.sa, { id: 'viz', version: 1, pictures: ['chart.png'] });
  assert.match(textOf(out), /This is your own review, so Postbox asks for none of its pictures: chart\.png\./);
  await f.idle();
  assert.equal(f.turnsOf('alpha').length, before + 1, 'no turn but the one that read');
  assert.equal(recordOf(f, f.sa)?.past, undefined);
});

test('#2731 a revision whose text alone changed shows the files of the revision before it', async () => {
  const f = await room({ 'chart.png': FIRST, 'old.png': OLD });
  const text = await f.edit('![chart.png](figs/chart.png)\n![old.png](figs/old.png)\nReworded.', ['chart.png', 'old.png']);
  assert.equal(text.result.isError, false, textOf(text));
  await f.idle();
  await writeFile(join(f.root, 'work', 'figs', 'chart.png'), png(40, 30, 0, 0x33));
  const redrawn = await f.edit('![chart.png](figs/chart.png)\nRedrawn.', ['chart.png']);
  assert.equal(redrawn.result.isError, false, textOf(redrawn));
  await f.idle();
  assert.equal(f.item().revision, 3);
  for (const version of [1, 2]) {
    const out = await readIn(f, 'beta', f.sb, { id: 'viz', version, pictures: ['chart.png', 'old.png'] });
    assert.deepEqual(
      imageParts(out).map((/** @type {any} */ p) => sha(Buffer.from(p.data, 'base64'))),
      [sha(FIRST), sha(OLD)],
      `revision ${version}’s`,
    );
  }
});

test('#2731 an ask for another earlier revision replaces the one before it', async () => {
  const f = await revisedRoom(FILES);
  await writeFile(join(f.root, 'work', 'figs', 'chart.png'), png(40, 30, 0, 0x44));
  const third = await f.edit('![chart.png](figs/chart.png)\nAgain.', ['chart.png']);
  assert.equal(third.result.isError, false, textOf(third));
  await f.idle();
  await f.during('beta', async (/** @type {any} */ c) => {
    await f.mcp(c, f.sb, 'read_message', { id: 'viz', version: 1, pictures: ['old.png'] });
    assert.deepEqual(recordOf(f, f.sb).past.names, ['old.png']);
    await f.mcp(c, f.sb, 'read_message', { id: 'viz', version: 2, pictures: ['chart.png'] });
    const { revision, names } = recordOf(f, f.sb).past;
    assert.deepEqual({ revision, names }, { revision: 2, names: ['chart.png'] }, 'revision 1’s old.png isn’t asked for of revision 2');
    c.text('Asked.');
  });
});

test('#2731 past the turns Postbox starts for a session’s reads in an hour, an earlier revision’s ask starts none', async () => {
  const f = await revisedRoom(FILES);
  const now = Date.now();
  f.rt.sessions.update(f.sb.id, () => ({ pictureWakes: Array.from({ length: 12 }, () => now) }));
  const before = f.turnsOf('beta').length;
  const out = await readIn(f, 'beta', f.sb, { id: 'viz', version: 1, pictures: ['chart.png'] });
  assert.match(textOf(out), /Postbox starts no turn for these just now; your next turn’s message carries them, whatever starts it: chart\.png\./);
  await f.idle();
  assert.equal(f.turnsOf('beta').length, before + 1, 'no turn but the one that read');
});

test('#2731 a turn says of an earlier revision’s pictures what returns each, apart from the current revision’s, and no hint of its own', () => {
  const left = [
    { name: 'a.png', itemId: 'it_1', why: 'room', past: true },
    { name: 'b.png', itemId: 'it_1', why: 'room' },
  ];
  const taken = [
    { itemId: 'it_1', revision: 3 },
    { itemId: 'it_1', revision: 2, past: true },
  ];
  const said = formatMessage({ kind: 'user', text: 'Go.', pictures: { as: 'files', readable: true, given: [], left, taken } }, () => null);
  assert.match(said, /: b\.png of it_1\. read_message \{ id: "it_1" \} returns them/);
  assert.match(said, /: a\.png of it_1\. read_message \{ id: "it_1", version: 2, pictures: \["a\.png"\] \} returns them/);
  assert.equal(said.match(/a\.png of it_1/g)?.length, 1, 'said once, with its own revision’s');
  assert.equal(said.match(/To see a picture as an earlier revision showed it/g)?.length, 1, 'the hint is the current revision’s alone');
});

test('#2731 an ask for an earlier revision whose turn Delivery doesn’t hold waiting counts none started', async () => {
  const f = await revisedRoom(FILES);
  const send = f.rt.delivery.send.bind(f.rt.delivery);
  f.rt.delivery.send = (/** @type {any} */ e, /** @type {any} */ o) =>
    e.retryId?.startsWith('review-pictures-earlier ') ? { state: 'stopped', retryId: e.retryId } : send(e, o);
  const before = f.turnsOf('beta').length;
  const out = await readIn(f, 'beta', f.sb, { id: 'viz', version: 1, pictures: ['chart.png'] });
  assert.match(textOf(out), /Postbox starts no turn for these just now; your next turn’s message carries them, whatever starts it: chart\.png\./);
  await f.idle();
  assert.equal(f.turnsOf('beta').length, before + 1);
  assert.equal(recordOf(f, f.sb).past.wakes, 0);
});
