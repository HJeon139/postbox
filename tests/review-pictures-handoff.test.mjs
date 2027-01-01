// Where a turn’s pictures meet the record at one point (#2581): a review that moves on while a taken
// follow-up fits it, a restart after a local follow-up took its check, a prompt that names what its parts left out, a
// mixed read stopped at its last wait, and the asks a session keeps. Each was a probe that failed by what it did.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { pictureParts } from '../server/adapters/turn-pictures.mjs';
import { followUp } from '../server/review-picture-asks.mjs';
import { recordPatch } from '../server/review-picture-record.mjs';
import { pendingDropped } from '../server/review-picture-settle.mjs';
import { editWhileTaken, FILES, forgotten, hostRead } from './review-pictures-asks-room.mjs';
import { room, sized } from './review-pictures-room.mjs';

const asks = await import('../server/review-picture-asks.mjs');
const isFollow = (/** @type {any} */ e) => e.retryId?.startsWith('review-pictures ');
const key = (/** @type {any} */ e) => e.retryId.split(' ').slice(-2).join(' ');

test('an edit while a taken follow-up fits drops the old revision’s batch whole, and the turn carries the new one', { timeout: 10_000 }, async () => {
  const f = await room(
    { 'a.png': sized(1000, 1), 'c.png': sized(1000, 2), 'b.png': sized(1000, 3) },
    { promptImages: 'parts', images: true },
    { perReview: 2 },
  );
  const start = f.turnsOf('beta').length;
  const serialized = await editWhileTaken(f);
  const id = f.item().id;
  const batches = f
    .turnsOf('beta')
    .slice(start)
    .map((r) => r.message.pictures)
    .filter(Boolean);
  for (const pics of batches)
    for (const t of pics.taken)
      for (const p of pics.given.filter((/** @type {any} */ x) => x.itemId === t.itemId)) assert.equal(p.revision, t.revision, p.name);
  const given = batches.flatMap((p) => p.given).filter((/** @type {any} */ p) => p.itemId === id);
  assert.deepEqual(
    given.map((/** @type {any} */ p) => [p.name, p.revision]),
    [['b.png', 2]],
    'only revision 2’s picture, labeled as its own',
  );
  assert.equal(serialized.filter((p) => p.type === 'image').length, given.length);
  const prompts = f
    .turnsOf('beta')
    .slice(start)
    .map((r) => formatMessage(r.message));
  // The edit’s notice names what won’t come; no picture line says revision 1’s came, or lists one.
  for (const t of prompts) assert.doesNotMatch(t, /come with this message: [^\n]*\b[ac]\.png|^- [ac]\.png/m);
  assert.match(prompts.join('\n'), /The pictures of revision 2 of review \S+ that your read_message asked for come with this message: b\.png\./);
});

test('a restart after a local follow-up took its check reopens that one entry, and spends no other', async () => {
  const f = await room(undefined, undefined, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    assert.match(await hostRead(f), /starts once this turn ends/);
    const { rt, sa } = f;
    const original = rt.delivery.waiting(sa.id).find(isFollow);
    rt.delivery.patch(original, { state: 'taken', takenBy: 'rt_cut_off' });
    rt.sessions.update(sa.id, (/** @type {any} */ s) =>
      recordPatch(s, f.item().id, 1, 'mock@', (r) => ({ ...r, held: [{ turn: 'rt_cut_off', asked: true, carried: ['chart.png'] }] })),
    );
    // As Postbox starts: the restart sweep, then Delivery’s start.
    pendingDropped(rt);
    rt.delivery.start();
    const checks = rt.delivery.waiting(sa.id).filter(isFollow);
    assert.deepEqual(
      checks.map((e) => [key(e), e.resend]),
      [['1 1', true]],
    );
    assert.equal(rt.store.pending.session(sa.id).reviewPictures[f.item().id].ask.wakes, 1, 'no second slot spent');
    c.text('Done.');
  });
});

test('a follow-up of a revision its review moved past starts nothing when a Retry or a restart reopens it', async () => {
  const f = await room(undefined, undefined, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    assert.match(await hostRead(f), /starts once this turn ends/);
    const { rt, sa } = f;
    rt.delivery.patch(rt.delivery.waiting(sa.id).find(isFollow), { state: 'taken', takenBy: 'rt_cut_off' });
    // The review moved on while that turn ran: its record starts over at revision 2.
    rt.sessions.update(sa.id, (/** @type {any} */ s) => recordPatch(s, f.item().id, 2, 'mock@', (r) => r));
    rt.delivery.start();
    assert.deepEqual(rt.delivery.waiting(sa.id).filter(isFollow).map(key), []);
    assert.deepEqual(
      rt.delivery
        .inbox(sa.id)
        .filter(isFollow)
        .map((e) => [key(e), e.state]),
      [['1 1', 'stopped']],
    );
    c.text('Done.');
  });
});

test('the delivery line names only what the final payload carries, and each omission with its reason', () => {
  const photo = {
    kind: 'review-picture',
    itemId: 'it_1',
    revision: 1,
    blockId: 'review',
    handle: 'alpha',
    name: 'a.png',
    path: '/nonexistent-postbox-test-file.png',
  };
  const parts = {
    kind: 'notice',
    text: 'Go.',
    pictures: { as: 'parts', given: [photo], left: [], taken: [{ itemId: 'it_1', revision: 1, asked: true, carried: ['a.png'], omitted: [] }] },
  };
  const text = formatMessage(parts);
  assert.equal(pictureParts(parts).length, 0);
  assert.doesNotMatch(text, /come with this message: a\.png/);
  assert.match(
    text.split('\n')[0],
    /^\[Postbox\] None of the pictures of revision 1 of review it_1 that your read_message asked for came with this message\.$/,
  );
  assert.match(text, /Not sent, as its file went as this message was made: a\.png of it_1\. read_message \{ id: "it_1" \} returns it/);
  // A backend that opens files is told they’re files to open, never that it’s shown them.
  const files = { kind: 'notice', text: 'Go.', pictures: { ...parts.pictures, as: 'files', missing: [], given: [{ ...photo, path: '/tmp/x.png' }] } };
  assert.match(
    formatMessage(files, () => '/tmp/x.png').split('\n')[0],
    /come with this message: a\.png\. Postbox can’t show them to you with it, so open each with your file tool/,
  );
});

test('a mixed local read stopped while it checks the files it asks for gives no path, and keeps nothing', async () => {
  const f = await room({ 'a.png': sized(1000, 1), 'b.png': sized(1000, 2) }, FILES);
  const id = f.item().id;
  const b = f.asked().message.pictures.given.find((/** @type {any} */ p) => p.name === 'b.png').path;
  const real = fs.promises.open;
  let starting = true;
  let asked = 0;
  /** @type {() => void} */
  let release = () => {};
  /** @type {() => void} */
  let entered = () => {};
  const ready = new Promise((r) => (entered = () => r(undefined)));
  const gate = new Promise((r) => (release = () => r(undefined)));
  // b.png’s copy can’t be opened as the turn starts, so the turn may not open it; the read, once beta no longer has
  // the pictures (forgotten), finds it, and asks for it, and its ask’s check of the file (askedLines) is held while the
  // person stops the turn.
  // @ts-expect-error a stand-in for b.png’s copy’s opens
  fs.promises.open = async (/** @type {any} */ p, /** @type {any[]} */ ...args) => {
    if (p === b && starting) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    if (p === b && !asked && String(new Error().stack).includes('askedLines')) {
      asked += 1;
      entered();
      await gate;
    }
    return real(p, ...args);
  };
  syncBuiltinESMExports();
  try {
    await f.during('beta', async (/** @type {any} */ c) => {
      starting = false;
      forgotten(f, f.sb);
      const turn = f.rt.turns.get(f.sb.id);
      const output = f.mcp(c, f.sb, 'read_message', { id });
      await ready;
      f.rt.stop(f.sb.id, { by: 'you' });
      release();
      const text = (await output).result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n');
      assert.match(text, /This turn was stopped, so this read gives none of the pictures/);
      assert.doesNotMatch(text, /- a\.png: /);
      assert.equal(turn.picturesRead, undefined, 'nothing of the read is kept');
    });
  } finally {
    release();
    fs.promises.open = real;
    syncBuiltinESMExports();
  }
  assert.equal(asked, 1, 'the ask’s check was held');
});

test('a session keeps at most ASKS open asks, those with a turn first, and an ask of a review that’s gone goes at a restart', async () => {
  const ASKS = asks.ASKS ?? 20;
  const f = await room();
  const { rt, sa } = f;
  for (let i = 0; i < ASKS + 5; i++)
    rt.sessions.update(sa.id, (/** @type {any} */ s) =>
      recordPatch(s, `it_other${i}`, 1, 'mock@', (r) => ({ ...r, ask: { names: ['x.png'], wakes: 3, at: i } })),
    );
  asks.lapseAsks?.(rt, sa.id);
  const open = () => Object.entries(rt.store.pending.session(sa.id).reviewPictures ?? {}).filter(([, r]) => /** @type {any} */ (r).ask?.names?.length);
  assert.equal(open().length, ASKS);
  assert.ok(!open().some(([id]) => ['it_other0', 'it_other4'].includes(id)), 'the oldest lapsed');
  assert.ok(
    rt.delivery.inbox(sa.id).some((/** @type {any} */ e) => e.source === 'notice' && /it_other0/.test(e.text ?? '')),
    'and the reader is told',
  );
  // None of those reviews is shown: a restart lets their asks go.
  pendingDropped(rt);
  assert.equal(open().length, 0);
});

test('a follow-up’s key is found in one pass, however long the inbox', async () => {
  const f = await room(undefined, FILES);
  const { rt, sa } = f;
  rt.sessions.update(sa.id, (/** @type {any} */ s) =>
    recordPatch(s, f.item().id, 1, 'mock@', (r) => ({ ...r, ask: { names: ['chart.png'], wakes: 0, at: 1 } })),
  );
  const inbox = rt.delivery.inbox.bind(rt.delivery);
  const long = Array.from({ length: 300_000 }, (_, i) => ({ id: `e${i}`, state: 'delivered', retryId: `other ${i}` }));
  rt.delivery.inbox = (/** @type {string} */ id) => (id === sa.id ? [...long, ...inbox(id)] : inbox(id));
  try {
    /** @type {any} */
    let out;
    assert.doesNotThrow(() => {
      out = followUp(rt, sa.id, f.item().id, { wake: false });
    });
    assert.equal(out.state, 'started');
  } finally {
    rt.delivery.inbox = inbox;
  }
});
