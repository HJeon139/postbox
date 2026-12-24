// The turn a read’s ask starts (#2581, server/review-pictures.mjs, followUp and askSettled): a hosted read whose agent
// can’t take a review’s pictures in its answer asks for them, and the next turn carries them. Only waiting work is the
// same work, so a later reread gets its own turn; a batch goes on while it makes headway, within FOLLOW_UPS; an ask is
// settled against its revision and the names a turn gave; a Stop during the read asks for nothing; and a session that
// can’t start a turn yet (paused, out of quota, failed) keeps the ask until it can. The reader here, alpha, isn’t asked
// to review: only its ask makes the review’s pictures due. A reread of pictures it has asks for none, so a spec that
// rereads first has it forget them, as a backend that starts its conversation over does (forgotten).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { missed } from '../server/adapters/turn-pictures.mjs';
import { recordPatch } from '../server/review-picture-record.mjs';
import { ask, checks, FOLLOW_UPS, forgotten, hostRead, names, open, promised, reads, replies, roomOf, turnsUpTo } from './review-pictures-asks-room.mjs';
import { sized } from './review-pictures-room.mjs';

test('a busy reader’s two reads share one turn, and a reread after its settled record was evicted gets its own, under a key of its own', async () => {
  const f = await roomOf(undefined);
  const first = await reads(f, 2);
  assert.match(first.texts[0], promised);
  assert.match(first.texts[1], /Postbox already asked for these: they come with your next turn’s message, which starts once this turn ends: chart\.png/);
  assert.deepEqual(first.turns, [[], ['chart.png']], 'one turn carries them for both reads');
  assert.deepEqual(open(f), []);
  for (let i = 0; i < 50; i++)
    f.rt.sessions.update(f.sa.id, (/** @type {any} */ s) => recordPatch(s, `other-${i}`, 1, 'mock@', (r) => ({ ...r, names: ['other.png'] })));
  assert.equal(f.rt.store.pending.session(f.sa.id).reviewPictures[f.item().id], undefined, 'the settled record went');
  const second = await reads(f);
  assert.match(second.texts[0], promised);
  assert.deepEqual(second.turns, [[], ['chart.png']], 'a delivered check doesn’t keep the next ask from its turn');
  assert.deepEqual(
    f.rt.delivery
      .inbox(f.sa.id)
      .filter((/** @type {any} */ e) => e.source === 'check')
      .map((/** @type {any} */ e) => [e.retryId.split(' ').slice(-2).join(' '), e.state]),
    [
      ['1 1', 'delivered'],
      ['1 2', 'delivered'],
    ],
  );
  assert.deepEqual(open(f), []);
  // Its message says first what came, from what it carried, once: its entry’s own text doesn’t show beside it.
  const prompt = formatMessage(f.turnsOf('alpha').at(-1).message);
  assert.match(
    prompt.split('\n')[0],
    /^\[Postbox\] The pictures of revision 1 of review \S+ that your read_message asked for come with this message: chart\.png\. Postbox can’t show them to you with it, so open each with your file tool before you judge it:$/,
  );
  assert.doesNotMatch(prompt, /Postbox started this turn|you’re asked to review/);
});

test('a turn that gave none of what was asked starts no other, keeps the ask, and names what waits', async () => {
  const f = await roomOf(undefined);
  const before = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    assert.match(await hostRead(f), promised);
    f.adapter.queue('alpha', async (/** @type {any} */ next) => {
      const p = f.turnsOf('alpha').at(-1).message.pictures;
      missed(p, p.given[0]);
      next.text('The file went as it was sent.');
    });
    c.text('Read it.');
  });
  await turnsUpTo(f, before + 3);
  assert.deepEqual(f.turnsOf('alpha').slice(before).map(names), [[], ['chart.png']], 'no turn after the one that made no headway');
  assert.deepEqual(open(f), ['chart.png']);
  const told = f.rt.delivery.inbox(f.sa.id).filter((/** @type {any} */ e) => e.source === 'notice' && /didn’t come with your turn/.test(e.text));
  assert.equal(told.length, 1);
  assert.match(told[0].text, /chart\.png/);
  const later = await f.during('alpha', async (/** @type {any} */ c) => {
    c.text('Another turn.');
    return names(f.turnsOf('alpha').at(-1));
  });
  assert.deepEqual(later, ['chart.png'], 'the next turn, whatever starts it, carries it');
  assert.deepEqual(open(f), []);
});

test('the person’s Stop stops a queued check, and the ask waits for the next turn', async () => {
  const f = await roomOf(undefined);
  const before = f.turnsOf('alpha').length;
  await f.during('alpha', async () => {
    assert.match(await hostRead(f), promised);
    f.rt.stop(f.sa.id, { by: 'you' });
  });
  await turnsUpTo(f, before + 2);
  assert.deepEqual(checks(f), ['stopped']);
  assert.deepEqual(f.turnsOf('alpha').slice(before).map(names), [[]], 'no turn starts after the Stop');
  assert.deepEqual(open(f), ['chart.png']);
  const next = await f.during('alpha', async (/** @type {any} */ c) => {
    c.text('Back.');
    return names(f.turnsOf('alpha').at(-1));
  });
  assert.deepEqual(next, ['chart.png']);
  assert.deepEqual(open(f), []);
  // And a reread later, once it no longer has them, still gets a turn: the stopped check isn’t the same work.
  forgotten(f);
  assert.deepEqual((await reads(f)).turns, [[], ['chart.png']]);
});

test('an older turn finishing leaves a newer revision’s ask, and its turn carries the new picture', async () => {
  const f = await roomOf({ 'a.png': sized(1000, 1), 'b.png': sized(1000, 2) }, { perReview: 1 });
  const before = f.turnsOf('alpha').length;
  /** @type {string} */
  let text = '';
  await f.during('alpha', async (/** @type {any} */ c) => {
    assert.match(await hostRead(f), promised);
    f.adapter.queue('alpha', async (/** @type {any} */ next) => {
      assert.deepEqual(names(f.turnsOf('alpha').at(-1)), ['a.png']);
      const changed = await f.edit('Second revision ![B](figs/b.png)', ['b.png']);
      assert.equal(changed.result.isError, false, changed.result.content[0].text);
      text = await hostRead(f);
      replies(f, 1);
      next.text('Reread the revised draft.');
    });
    c.text('Read it.');
  });
  await turnsUpTo(f, before + 3);
  assert.equal(f.item().revision, 2);
  assert.match(text, /revision 2/);
  assert.match(text, promised);
  // alpha’s turns carry each revision’s picture once, as its asks owed them.
  assert.deepEqual(
    f
      .turnsOf('alpha')
      .slice(before)
      .map(names)
      .filter((n) => n.length),
    [['a.png'], ['b.png']],
  );
  assert.deepEqual(checks(f), ['delivered', 'delivered']);
  assert.deepEqual((f.rt.store.pending.session(f.sa.id).reviewPictures?.[f.item().id] ?? ask(f)).revision, 2);
  assert.deepEqual(open(f), []);
});

test('a turn another entry starts first carries a newer revision’s ask, and its follow-up stops, as it owes nothing', async () => {
  const f = await roomOf({ 'a.png': sized(1000, 1), 'b.png': sized(1000, 2) }, { perReview: 1 });
  const before = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    assert.match(await hostRead(f), promised);
    f.adapter.queue('alpha', async (/** @type {any} */ next) => {
      const changed = await f.edit('Second revision ![B](figs/b.png)', ['b.png']);
      assert.equal(changed.result.isError, false, changed.result.content[0].text);
      // An entry a turn takes alone, as a review’s entry to its author is (entry-groups.mjs, alone), waits before the
      // read queues its follow-up: it leads alpha’s next turn.
      f.rt.delivery.send({ sessionId: f.sa.id, threadId: f.t.id, source: 'review', itemId: f.item().id, from: 'beta' });
      assert.match(await hostRead(f), promised);
      replies(f, 1);
      next.text('Reread the revised draft.');
    });
    c.text('Read it.');
  });
  await turnsUpTo(f, before + 3);
  const after = f.turnsOf('alpha').slice(before);
  assert.deepEqual(after.map(names), [[], ['a.png'], ['b.png']], 'the turn the other entry started carried b.png, and no turn came after it');
  assert.match(formatMessage(after[2].message), /revision 2 of review \S+ that your read_message asked for come with this message: b\.png/);
  assert.deepEqual(checks(f), ['delivered', 'stopped'], 'the follow-up for revision 2 stopped once that turn delivered b.png');
  assert.deepEqual(open(f), []);
});

test('a read whose turn is stopped while it checks the pictures gives its text and asks for nothing', async () => {
  const f = await roomOf(undefined);
  const path = f.asked().message.pictures.given[0].path;
  /** @type {() => void} */
  let entered = () => {};
  /** @type {() => void} */
  let release = () => {};
  const ready = new Promise((ok) => {
    entered = () => ok(undefined);
  });
  const wait = new Promise((ok) => {
    release = () => ok(undefined);
  });
  const open0 = fs.promises.open;
  let held = false;
  // @ts-expect-error
  fs.promises.open = async (p, ...a) => {
    if (p === path && !held) {
      held = true;
      entered();
      await wait;
    }
    return open0(p, ...a);
  };
  syncBuiltinESMExports();
  const before = f.turnsOf('alpha').length;
  try {
    const read = f.during('alpha', () => hostRead(f));
    await ready;
    replies(f, 1);
    f.rt.stop(f.sa.id, { by: 'you' });
    release();
    const text = await read;
    await turnsUpTo(f, before + 2);
    assert.match(text, /!\[chart\.png\]\(figs\/chart\.png\)/, 'the draft’s text comes still');
    assert.match(text, /This turn was stopped, so Postbox asked for none of these, and starts no turn for them: chart\.png/);
    assert.doesNotMatch(text, promised);
    assert.deepEqual(f.turnsOf('alpha').slice(before).map(names), [[]]);
    assert.deepEqual(checks(f), []);
    assert.equal(ask(f), undefined);
  } finally {
    release();
    fs.promises.open = open0;
    syncBuiltinESMExports();
  }
});

test(`rereads start at most FOLLOW_UPS.perRevision (${FOLLOW_UPS.perRevision}) turns for a revision, and past it the ask waits for the next turn`, async () => {
  const f = await roomOf(undefined);
  for (let i = 0; i < FOLLOW_UPS.perRevision; i++) {
    forgotten(f);
    assert.deepEqual((await reads(f)).turns, [[], ['chart.png']]);
  }
  forgotten(f);
  const past = await reads(f, 1, 0);
  assert.match(past.texts[0], new RegExp(`Postbox starts no turn for these, as it started ${FOLLOW_UPS.perRevision} for revision 1 of this review already`));
  assert.deepEqual(past.turns, [[]]);
  assert.deepEqual(open(f), ['chart.png']);
  const next = await f.during('alpha', async (/** @type {any} */ c) => {
    c.text('Next.');
    return names(f.turnsOf('alpha').at(-1));
  });
  assert.deepEqual(next, ['chart.png']);
});
