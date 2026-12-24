// Races between a read’s ask, the turns that carry it, and the record they share (#2581, round 6’s review): each was a
// probe that showed the fault, and asserts here what the one record (review-picture-record.mjs) does instead. The
// reader, alpha, isn’t the review’s author, gamma: an author asks for none of its own review’s pictures.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { missed } from '../server/adapters/turn-pictures.mjs';
import { onTool } from '../server/remote/turns-tools.mjs';
import { askOf, FOLLOW_UPS, forgotten } from './review-pictures-asks-room.mjs';

const { ASKS = 20 } = await import('../server/review-picture-asks.mjs');

import { holdOpen, room, sized } from './review-pictures-room.mjs';

const FILES = { promptImages: 'files' };
const names = (/** @type {any} */ g) => g?.message?.pictures?.given.map((/** @type {any} */ p) => p.name) ?? [];
const inbox = (/** @type {any} */ f) => f.rt.delivery.inbox(f.sa.id);
const session = (/** @type {any} */ f) => f.rt.store.pending.session(f.sa.id);
/** What alpha still owes of each review it asked for, by id. @param {any} f */
const owed = (f) => {
  const se = session(f);
  const ids = new Set([...Object.keys(se.reviewPictures ?? {}), ...Object.keys(se.pictureAsks ?? {})]);
  return Object.fromEntries([...ids].map((id) => [id, askOf(se, id)?.names ?? []]));
};
let serial = 0;
/** A read_message of alpha’s host turn, whose daemon carries no pictures: its text. @param {any} f @param {string} [id] */
async function read(f, id = 'viz') {
  const turn = { ...f.rt.turns.get(f.sa.id), remote: { hostId: 'host-fixture' } };
  /** @type {any} */
  let answer;
  const rts = {
    rt: f.rt,
    applying: new Set(),
    byTurn: new Map([['hturn', { sessionId: f.sa.id, rt: turn }]]),
    needed: new Map([
      [
        'host-fixture',
        {
          link: {
            send: (/** @type {any} */ m) => {
              answer = m;
              return true;
            },
          },
        },
      ],
    ]),
  };
  await onTool(/** @type {any} */ (rts), 'host-fixture', { turn: 'hturn', id: `read${++serial}`, name: 'read_message', args: { id } });
  assert.equal(answer.ok, true, answer.text);
  return /** @type {string} */ (answer.text);
}
const reply = (/** @type {any} */ f) => f.adapter.queue('alpha', async (/** @type {any} */ c) => c.text('Done.'));
const idle = async (/** @type {any} */ f) => {
  await sleep(60);
  await f.idle();
};
const checkStates = (/** @type {any} */ f) =>
  inbox(f)
    .filter((/** @type {any} */ e) => e.source === 'check')
    .map((/** @type {any} */ e) => [e.retryId.split(' ').slice(-2).join(' '), e.state]);

test('an older read that finishes after the review changed asks for nothing, and a reread of the new revision gets its own turn', async () => {
  const f = await room({ 'a.png': sized(1000, 1), 'b.png': sized(1000, 2) }, FILES, { perReview: 1, author: 'gamma' });
  const { ready, release, real } = holdOpen(f.asked().message.pictures.given.find((/** @type {any} */ p) => p.name === 'a.png').path);
  try {
    await f.during('alpha', async (/** @type {any} */ c) => {
      const old = read(f);
      await ready;
      const changed = await f.edit('revision 2 ![b](figs/b.png)', ['b.png']);
      assert.equal(changed.result.isError, false, changed.result.content[0].text);
      assert.match(await read(f), /revision 2/);
      release();
      const result = await old;
      assert.match(result, /changed to revision 2 while this read ran/);
      assert.doesNotMatch(result, /starts once this turn ends/);
      assert.equal(session(f).reviewPictures[f.item().id].revision, 2, 'the older read left the newer ask as it was');
      reply(f);
      c.text('Read both revisions.');
    });
  } finally {
    release();
    fs.promises.open = real;
    syncBuiltinESMExports();
  }
  await idle(f);
  assert.deepEqual(checkStates(f), [['2 1', 'delivered']]);
  assert.equal(askOf(session(f), f.item().id).wakes, 1, 'its count stands');
  const before = f.turnsOf('alpha').length;
  // A reread once alpha no longer has b.png (forgotten): one of a picture it has asks for nothing.
  forgotten(f);
  const again = await f.during('alpha', async (/** @type {any} */ c) => {
    const answer = await read(f);
    reply(f);
    c.text('Reread');
    return answer;
  });
  await idle(f);
  assert.match(again, /starts once this turn ends: b\.png/);
  assert.deepEqual(f.turnsOf('alpha').slice(before).map(names), [[], ['b.png']]);
  assert.deepEqual(checkStates(f), [
    ['2 1', 'delivered'],
    ['2 2', 'delivered'],
  ]);
  assert.deepEqual(owed(f)[f.item().id], []);
});

test('two asks one turn has no room for together come in two turns, with no notice that a file went, and nothing comes again', async () => {
  const f = await room({ 'a.png': sized(1_400_000, 1), 'b.png': sized(1_400_000, 2) }, FILES, { perReview: 1, author: 'gamma' });
  const start = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    for (const id of ['viz', 'viz-2']) assert.match(await read(f, id), /starts once this turn ends/);
    reply(f);
    reply(f);
    c.text('Two reads.');
  });
  await idle(f);
  const after = f.turnsOf('alpha').slice(start);
  assert.deepEqual(after.map(names), [[], ['a.png'], ['b.png']]);
  assert.equal(after[1].message.pictures.left[0].why, 'room');
  assert.deepEqual(Object.values(owed(f)).flat(), []);
  assert.equal(
    inbox(f).some((/** @type {any} */ e) => e.source === 'notice' && /a file went while it was sent/.test(e.text)),
    false,
  );
  assert.ok(checkStates(f).every(([, s]) => s === 'delivered'));
  assert.equal(session(f).state, 'idle');
  await f.during('alpha', async (/** @type {any} */ c) => c.text('Later.'));
  assert.deepEqual(names(f.turnsOf('alpha').at(-1)), [], 'and nothing comes again');
});

test('a reread in the turn whose transport left its picture out says it didn’t come, as settlement counts it', async () => {
  const f = await room(undefined, FILES, { author: 'gamma' });
  /** @type {string} */
  let repeated = '';
  await f.during('alpha', async (/** @type {any} */ c) => {
    assert.match(await read(f), /starts once this turn ends/);
    f.adapter.queue('alpha', async (/** @type {any} */ follow) => {
      const batch = f.turnsOf('alpha').at(-1).message.pictures;
      missed(batch, batch.given[0]);
      repeated = await read(f);
      follow.text('Could not see the attachment.');
    });
    c.text('Read review.');
  });
  await idle(f);
  assert.doesNotMatch(repeated, /These came with this turn’s message/);
  assert.match(repeated, /their files went as its message was sent, so they didn’t come with it: chart\.png/);
});

test('reads of 51 reviews keep at most ASKS asks, those with a turn first, start at most FOLLOW_UPS.perHour turns, none of them empty, and the first carries the first', async () => {
  const figures = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`p${i}.png`, sized(1000, i)]));
  const f = await room(figures, FILES, { perReview: 1, author: 'gamma' });
  const before = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    for (let i = 0; i < 51; i++) {
      const answer = await read(f, i === 0 ? 'viz' : `viz-${i + 1}`);
      if (i >= FOLLOW_UPS.perHour) assert.match(answer, /last hour/);
    }
    for (let i = 0; i < FOLLOW_UPS.perHour + 1; i++) reply(f);
    c.text('Read 51 reviews.');
  });
  await idle(f);
  const follow = f
    .turnsOf('alpha')
    .slice(before + 1)
    .map(names);
  assert.ok(follow.length <= FOLLOW_UPS.perHour, `${follow.length} turns`);
  assert.equal(follow.filter((x) => !x.length).length, 0, 'no turn started with nothing to carry');
  assert.equal(follow[0]?.[0], 'p0.png');
  const se = session(f);
  // Every review’s picture reached alpha, is still owed, or alpha was told its ask lapsed, with the read that asks again.
  const owing = Object.values(se.reviewPictures ?? {}).flatMap((/** @type {any} */ r) => r.ask?.names ?? []);
  assert.ok(Object.values(se.reviewPictures ?? {}).filter((/** @type {any} */ r) => r.ask?.names?.length).length <= ASKS);
  const lapsed = inbox(f)
    .filter((/** @type {any} */ e) => e.source === 'notice' && /asks for review pictures lapse/.test(e.text ?? ''))
    .flatMap((/** @type {any} */ e) => [...e.text.matchAll(/read_message \{ id: "([^"]+)" \}/g)].map((m) => m[1]));
  assert.equal(new Set([...follow.flat(), ...owing]).size + new Set(lapsed).size, 51);
  assert.ok((se.pictureWakes ?? []).length <= FOLLOW_UPS.perHour);
});

test('the review whose read started a turn goes first in it, ahead of an older ask past its count', async () => {
  const figures = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`p${i}.png`, sized(1_400_000, i)]));
  const f = await room(figures, FILES, { perReview: 6, author: 'gamma' });
  const before = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    assert.match(await read(f), /starts once this turn ends/);
    for (let i = 0; i < 3; i++) reply(f);
    c.text('Read the big review.');
  });
  await idle(f);
  assert.deepEqual(f.turnsOf('alpha').slice(before).map(names), [[], ['p0.png'], ['p1.png'], ['p2.png']]);
  const beforeNew = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    assert.match(await read(f, 'viz-2'), /starts once this turn ends: p6\.png/);
    reply(f);
    c.text('Read the small review.');
  });
  await idle(f);
  const outcomes = f.turnsOf('alpha').slice(beforeNew).map(names);
  assert.equal(outcomes[1]?.[0], 'p6.png', `the newer review’s turn: ${JSON.stringify(outcomes)}`);
  const small = Object.entries(owed(f)).find(([id]) => id !== f.item().id);
  assert.deepEqual(small?.[1], []);
});

test('a split follow-up that runs out of quota keeps its next turn waiting, for after the quota is back', async () => {
  const f = await room({ 'a.png': sized(1_400_000, 1), 'b.png': sized(1_400_000, 2) }, FILES, { author: 'gamma' });
  const before = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    assert.match(await read(f), /starts once this turn ends/);
    f.adapter.queue('alpha', async (/** @type {any} */ next) => {
      next.text('I can see the first picture.');
      throw Object.assign(new Error('You’ve hit your limit.'), { quota: { until: Date.now() + 3_600_000 } });
    });
    reply(f);
    c.text('Read.');
  });
  await idle(f);
  assert.deepEqual(f.turnsOf('alpha').slice(before).map(names), [[], ['a.png']], 'no turn starts while out of quota');
  assert.deepEqual(checkStates(f), [
    ['1 1', 'delivered'],
    ['1 2', 'waiting'],
  ]);
  assert.ok(session(f).quota, 'the quota is recorded');
  assert.deepEqual(owed(f)[f.item().id], ['b.png']);
});
