// What a stopped, retried or restarted follow-up may leave behind (#2581): a fitter the person stops
// after an edit asks for nothing, an entry no open ask owes starts no turn however its record went (an edit, eviction,
// a review that’s gone), and a restart keeps a session’s open asks within ASKS, past it only for asks a follow-up waits
// for. Round 9’s review added a Stop during the replacement revision’s fit and asks saved at the same millisecond. Each
// was a probe that failed by what it did.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { followUp } from '../server/review-picture-asks.mjs';
import { picturesOf } from '../server/review-picture-files.mjs';
import { recordPatch } from '../server/review-picture-record.mjs';
import { pendingDropped } from '../server/review-picture-settle.mjs';
import { editWhileTaken, forgotten, hostRead } from './review-pictures-asks-room.mjs';
import { holdOpen, room, sized } from './review-pictures-room.mjs';

const ASKS = (await import('../server/review-picture-asks.mjs')).ASKS ?? 20;
const isFollow = (/** @type {any} */ e) => e.retryId?.startsWith('review-pictures ');
const key = (/** @type {any} */ e) => e.retryId.split(' ').slice(-2).join(' ');
/** The session’s records that still owe pictures. @param {any} rt @param {string} id */
const openAsks = (rt, id) => Object.entries(rt.store.pending.session(id).reviewPictures ?? {}).filter(([, r]) => /** @type {any} */ (r).ask?.names?.length);

test('a follow-up the person stops while it fits, after an edit, asks for nothing, and a restart starts nothing for it', { timeout: 10_000 }, async () => {
  const f = await room(
    { 'a.png': sized(1000, 1), 'c.png': sized(1000, 2), 'b.png': sized(1000, 3) },
    { promptImages: 'parts', images: true },
    { perReview: 2 },
  );
  await editWhileTaken(f, true);
  assert.equal(f.rt.turns.has(f.sb.id), false, 'the stopped turn exited');
  const record = f.rt.store.pending.session(f.sb.id).reviewPictures?.[f.item().id];
  assert.equal(record?.ask?.names?.length ?? 0, 0, 'no ask of revision 2 was made after the Stop');
  pendingDropped(f.rt);
  f.rt.delivery.start();
  const follows = f.rt.delivery.inbox(f.sb.id).filter(isFollow);
  assert.deepEqual(follows.filter((/** @type {any} */ e) => e.state === 'waiting').map(key), [], 'nothing waits for the agent');
  assert.ok(!follows.some((/** @type {any} */ e) => key(e).startsWith('2 ')), 'no follow-up of revision 2 was made');
});

/**
 * alpha’s host read asks for chart.png, its follow-up is taken by a turn cut off, and gamma moves the review to revision 2,
 * whose idle record the next 55 records’ writes evict. Returns that entry. @param {any} f
 */
async function evictedAfterEdit(f) {
  const { rt, sa } = f;
  assert.match(await hostRead(f), /starts once this turn ends/);
  const id = f.item().id;
  const original = rt.delivery.waiting(sa.id).find(isFollow);
  rt.delivery.patch(original, { state: 'taken', takenBy: 'rt_cut_off' });
  const result = await f.edit('edited revision');
  assert.equal(result.result.isError, false, result.result.content[0].text);
  assert.equal(rt.store.pending.session(sa.id).reviewPictures[id].revision, 2);
  for (let i = 0; i < 55; i++) rt.sessions.update(sa.id, (/** @type {any} */ s) => recordPatch(s, `it_idle_${i}`, 1, 'mock@', (r) => r));
  assert.equal(rt.store.pending.session(sa.id).reviewPictures[id], undefined, 'revision 2’s record was evicted');
  return original;
}

test('a restart stops an old taken follow-up after the record that replaced it was evicted', async () => {
  const f = await room(undefined, undefined, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const { rt, sa } = f;
    const original = await evictedAfterEdit(f);
    pendingDropped(rt);
    rt.delivery.start();
    assert.equal(rt.delivery.inbox(sa.id).find((/** @type {any} */ e) => e.id === original.id).state, 'stopped');
    assert.deepEqual(rt.delivery.waiting(sa.id).filter(isFollow).map(key), []);
    c.text('Done.');
  });
});

test('a Retry stops an old taken follow-up after the record that replaced it was evicted', async () => {
  const f = await room(undefined, undefined, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const { rt, sa } = f;
    const original = await evictedAfterEdit(f);
    rt.turnService.retryEntries(sa.id, 'rt_cut_off', []);
    assert.equal(rt.delivery.inbox(sa.id).find((/** @type {any} */ e) => e.id === original.id).state, 'stopped');
    c.text('Done.');
  });
});

test('a restart stops a waiting follow-up whose ask went with its review', async () => {
  const f = await room();
  const { rt, sa } = f;
  rt.sessions.update(sa.id, (/** @type {any} */ s) => recordPatch(s, 'it_gone', 1, 'mock@', (r) => ({ ...r, ask: { names: ['x.png'], wakes: 0, at: 1 } })));
  assert.equal(followUp(rt, sa.id, 'it_gone', { wake: false }).state, 'started');
  const entry = rt.delivery.waiting(sa.id).find(isFollow);
  pendingDropped(rt);
  assert.equal(openAsks(rt, sa.id).length, 0, 'the ask of a review not shown went');
  rt.delivery.start();
  assert.equal(rt.delivery.inbox(sa.id).find((/** @type {any} */ e) => e.id === entry.id).state, 'stopped');
});

/** alpha shows n more reviews, each with chart.png. @param {any} f @param {number} n */
async function moreReviews(f, n) {
  await f.during('alpha', async (/** @type {any} */ c) => {
    for (let i = 1; i <= n; i++) {
      const out = await f.mcp(c, f.sa, 'show_block', { block: f.block('another review', ['chart.png'], `more-${i}`) });
      assert.equal(out.result.isError, false, out.result.content[0].text);
    }
    c.text('Done.');
  });
  return f.rt.store.items(f.t.id).filter((/** @type {any} */ i) => i.block?.id?.startsWith('more-'));
}

test('a restart keeps at most ASKS open asks of reviews still shown, the newest', async () => {
  const f = await room();
  const { rt, sa } = f;
  const items = await moreReviews(f, ASKS + 1);
  for (const [i, it] of items.entries())
    rt.sessions.update(sa.id, (/** @type {any} */ s) =>
      recordPatch(s, it.id, 1, 'mock@', (r) => ({ ...r, ask: { names: ['chart.png'], wakes: 3, at: i + 1 } })),
    );
  pendingDropped(rt);
  rt.delivery.start();
  const open = openAsks(rt, sa.id).map(([id]) => id);
  assert.equal(open.length, ASKS);
  assert.ok(!open.includes(items[0].id), 'the oldest lapsed');
});

test('a restart keeps every ask a follow-up waits for, past ASKS too, and lets only the others lapse', async () => {
  const f = await room();
  const { rt, sa } = f;
  const items = await moreReviews(f, ASKS + 3);
  for (const [i, it] of items.entries()) {
    rt.sessions.update(sa.id, (/** @type {any} */ s) =>
      recordPatch(s, it.id, 1, 'mock@', (r) => ({ ...r, ask: { names: ['chart.png'], wakes: 1, at: i + 1 } })),
    );
    // All but the newest have a follow-up waiting, as a session saved before the limit can.
    if (i < ASKS + 2)
      rt.delivery.send(
        {
          sessionId: sa.id,
          threadId: sa.threadId,
          source: 'check',
          text: 'The pictures you asked for',
          message: { kind: 'notice', text: 'x' },
          retryId: `review-pictures ${it.id} 1 1`,
        },
        { wake: false },
      );
  }
  pendingDropped(rt);
  rt.delivery.start();
  const open = new Set(openAsks(rt, sa.id).map(([id]) => id));
  assert.equal(open.size, ASKS + 2, 'the 22 a follow-up waits for are kept');
  assert.ok(!open.has(items.at(-1).id), 'the one with no follow-up lapsed, though it is the newest');
  // Delivery’s start wakes alpha, whose turn may take one of them already.
  const live = rt.delivery
    .inbox(sa.id)
    .filter((/** @type {any} */ e) => isFollow(e) && (e.state === 'waiting' || e.state === 'taken'))
    .map((/** @type {any} */ e) => e.retryId.split(' ')[1]);
  assert.deepEqual(new Set(live), open, 'each kept ask keeps its follow-up');
});

test('a restart reads no conversation for a session with no open ask', async () => {
  const f = await room();
  const { rt } = f;
  const threads = rt.threads.conversationThreads.bind(rt.threads);
  let scans = 0;
  rt.threads.conversationThreads = (/** @type {string} */ id) => {
    scans += 1;
    return threads(id);
  };
  try {
    pendingDropped(rt);
  } finally {
    rt.threads.conversationThreads = threads;
  }
  assert.equal(scans, 0);
});

test('no turn takes a waiting follow-up that no open ask owes, before any wake stops it', async () => {
  const f = await room();
  const { rt, sa } = f;
  const entry = rt.delivery.send(
    {
      sessionId: sa.id,
      threadId: sa.threadId,
      source: 'check',
      text: 'The pictures you asked for',
      message: { kind: 'notice', text: 'x' },
      retryId: 'review-pictures it_spent 1 1',
    },
    { wake: false },
  );
  assert.equal(entry.state, 'waiting');
  assert.deepEqual(
    rt.delivery.take(sa.id, 'turn_probe').map((/** @type {any} */ t) => t.id ?? t.entry?.id),
    [],
  );
  assert.equal(rt.delivery.inbox(sa.id).find((/** @type {any} */ e) => e.id === entry.id).state, 'waiting');
});

/** The follow-up entries of beta’s session, as revision and count, and state. @param {any} f */
const followsOf = (f) =>
  f.rt.delivery
    .inbox(f.sb.id)
    .filter(isFollow)
    .map((/** @type {any} */ e) => [key(e), e.state]);

test('a follow-up the person stops while it fits the replacement revision asks for nothing, and a restart starts nothing for it', {
  timeout: 10_000,
}, async () => {
  const f = await room(
    { 'a.png': sized(1000, 1), 'c.png': sized(1000, 2), 'b.png': sized(1000, 3) },
    { promptImages: 'parts', images: true },
    { perReview: 2 },
  );
  const askNow = () => f.rt.store.pending.session(f.sb.id).reviewPictures?.[f.item().id]?.ask?.names ?? [];
  /** @type {any} */
  let first;
  /** @type {any} */
  let second;
  /** @type {() => void} */
  let hooked = () => {};
  const ready = new Promise((r) => (hooked = () => r(undefined)));
  const readers = f.during('beta', async (/** @type {any} */ c) => {
    forgotten(f, f.sb);
    assert.match(await hostRead(f, f.sb), /starts once this turn ends: a\.png/);
    first = holdOpen(f.asked().message.pictures.given[1].path);
    hooked();
    c.text('Read.');
  });
  await ready;
  await first.ready;
  /** @type {(a: any) => void} */
  let editDone = () => {};
  const edited = new Promise((r) => (editDone = r));
  const authors = f.during('alpha', async (/** @type {any} */ c) => {
    editDone(await f.mcp(c, f.sa, 'update_block', { block: f.block('revision 2 ![b](figs/b.png)', ['b.png']) }));
    c.text('Updated.');
  });
  /** @type {any} */
  let stopped;
  try {
    const answer = /** @type {any} */ (await edited);
    assert.equal(answer.result.isError, false, answer.result.content[0].text);
    const now = f.rt.store.pending.item(f.t.id, f.item().id);
    assert.equal(now.revision, 2);
    // The first fit is let go, and the second, of revision 2, held at its picture’s open.
    second = holdOpen(picturesOf(f.rt.assets, f.t.id, now)[0].from);
    first.release();
    await second.ready;
    stopped = f.rt.turns.get(f.sb.id);
    assert.ok(f.rt.stop(f.sb.id, { by: 'you' }));
  } finally {
    second?.release();
    first.release();
    fs.promises.open = first.real;
    syncBuiltinESMExports();
  }
  await Promise.all([readers, authors, stopped?.exited]);
  assert.deepEqual(askNow(), [], 'no ask of revision 2 was saved after the Stop');
  pendingDropped(f.rt);
  assert.ok(!followsOf(f).some(([k]) => k.startsWith('2 ')), 'a restart queues no follow-up of revision 2');
});

test('a restart keeps the most recently written of asks saved at the same millisecond', async () => {
  const f = await room();
  const { rt, sa } = f;
  const items = await moreReviews(f, ASKS + 1);
  // Written in order, each at the same stored millisecond: recordPatch moves each written record to the end.
  for (const it of items)
    rt.sessions.update(sa.id, (/** @type {any} */ s) => recordPatch(s, it.id, 1, 'mock@', (r) => ({ ...r, ask: { names: ['chart.png'], wakes: 3, at: 1 } })));
  pendingDropped(rt);
  const open = new Set(openAsks(rt, sa.id).map(([id]) => id));
  assert.equal(open.size, ASKS);
  assert.deepEqual(
    items.filter((/** @type {any} */ i) => !open.has(i.id)).map((/** @type {any} */ i) => i.id),
    [items[0].id],
    'the first written lapsed, not the newest',
  );
});
