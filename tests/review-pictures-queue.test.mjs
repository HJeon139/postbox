// What a read’s ask is matched by, and what it may say (#2581, round 6’s review): its follow-up is matched by item and
// revision, numbered past every key the inbox still holds, charged only once queued; a read stopped while it checks
// gives nothing; and a store that fails names nothing of this computer to the agent.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { unsaved } from '../server/tool-gate.mjs';
import { askOf, FILES, hostRead, names } from './review-pictures-asks-room.mjs';
import { holdOpen, imageParts, room, sized } from './review-pictures-room.mjs';

const read = (/** @type {any} */ f) => hostRead(f);
const inbox = (/** @type {any} */ f) => f.rt.delivery.inbox(f.sa.id);
const session = (/** @type {any} */ f) => f.rt.store.pending.session(f.sa.id);
const idle = async (/** @type {any} */ f) => {
  await sleep(60);
  await f.idle();
};
const checkStates = (/** @type {any} */ f) =>
  inbox(f)
    .filter((/** @type {any} */ e) => e.source === 'check')
    .map((/** @type {any} */ e) => [e.retryId.split(' ').slice(-2).join(' '), e.state]);

test('an edit while a read’s turn waits retires that turn and its ask, and tells the reader, so no turn promises the old revision', async () => {
  const figures = { 'a.png': sized(1000, 1), 'filler.png': sized(1000, 2), 'b.png': sized(1_400_000, 3), 'c.png': sized(1_400_000, 4) };
  const f = await room(figures, FILES, { perReview: 2, author: 'gamma' });
  const before = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    assert.match(await read(f), /starts once this turn ends: a\.png, filler\.png/);
    const changed = await f.edit('revision 2 ![b](figs/b.png) ![c](figs/c.png)', ['b.png', 'c.png']);
    assert.equal(changed.result.isError, false, changed.result.content[0].text);
    c.text('Read and updated.');
  });
  await idle(f);
  assert.deepEqual(checkStates(f), [['1 1', 'stopped']]);
  assert.deepEqual(f.turnsOf('alpha').slice(before).flatMap(names), [], 'no turn carried revision 2 under revision 1’s ask');
  assert.equal(session(f).reviewPictures?.[f.item().id]?.ask, undefined);
  const told = inbox(f).filter((/** @type {any} */ e) => e.source === 'notice' && /changed to revision 2/.test(e.text ?? ''));
  assert.equal(told.length, 1);
  assert.match(told[0].text, /a\.png, filler\.png/);
  for (const e of inbox(f).filter((/** @type {any} */ e) => e.source === 'check')) assert.doesNotMatch(e.message.text, /a\.png|revision 1/);
});

test('a turn Delivery doesn’t queue spends neither the review’s count nor the hour’s', async () => {
  const f = await room(undefined, FILES, { author: 'gamma' });
  const send = f.rt.delivery.send.bind(f.rt.delivery);
  f.rt.delivery.send = (/** @type {any} */ e, /** @type {any} */ o) => (e.source === 'check' ? { ...e, state: 'stopped' } : send(e, o));
  const answer = await f.during('alpha', async (/** @type {any} */ c) => {
    try {
      return await read(f);
    } finally {
      f.rt.delivery.send = send;
      c.text('Read.');
    }
  });
  assert.match(answer, /couldn’t queue a turn/);
  assert.equal(askOf(session(f), f.item().id).wakes, 0);
  assert.deepEqual(session(f).pictureWakes ?? [], []);
});

test('a read whose turn is stopped while it checks the files returns none of them, and keeps nothing of them', async () => {
  // gamma shows it, so alpha’s read is a reader’s: an author’s gives none of its own pictures.
  const f = await room(undefined, undefined, { author: 'gamma' });
  const { ready, release, real } = holdOpen(f.asked().message.pictures.given[0].path);
  const id = f.item().id;
  try {
    await f.during('alpha', async (/** @type {any} */ c) => {
      const output = f.mcp(c, f.sa, 'read_message', { id });
      await ready;
      f.rt.stop(f.sa.id, { by: 'you' });
      release();
      const result = await output;
      assert.equal(imageParts(result).length, 0);
      assert.match(result.result.content[0].text, /This turn was stopped, so this read gives none of the pictures/);
      assert.equal(session(f).reviewPictures?.[id], undefined, 'no record of the read');
    });
  } finally {
    release();
    fs.promises.open = real;
    syncBuiltinESMExports();
  }
});

test('a read that can’t save its ask, or be sure it’s saved, says what to do, and not why the store failed', async () => {
  const f = await room(undefined, FILES, { author: 'gamma' });
  const secret = '/private/store/events.log';
  const answer = await f.during('alpha', async (/** @type {any} */ c) => {
    const store = f.rt.store;
    store.writable = false;
    store.cause = new Error(`Postbox can’t write its event log (EACCES): open ${secret}`);
    try {
      return await read(f);
    } finally {
      store.writable = true;
      store.cause = null;
      c.text('Read.');
    }
  });
  assert.ok(!answer.includes(secret), answer);
  assert.match(answer, /can’t save an ask for these just now.*once it can asks for them again/s);
  const unsavedRt = { store: { savedThrough: 0, state: { seq: 1 }, flush: () => Promise.reject(new Error(`EIO: write ${secret}`)) } };
  const said = await unsaved(unsavedRt, 'read_message', { saves: true });
  assert.ok(said && !said.includes(secret), said ?? '');
});
