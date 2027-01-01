// The turn a read’s ask starts (#2581, followUp and askSettled): a hosted read whose agent can’t take a review’s
// pictures in its answer asks for them, and the next turn carries them. A later reread gets its own turn; a batch goes
// on while it makes headway, with no limit; an ask settles against its revision; a Stop during the read asks for
// nothing; a session that can’t start a turn yet keeps the ask. The reader, alpha, isn’t asked to review, and forgets
// the pictures before a reread (forgotten), as a read of pictures it has asks for none.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { missed } from '../server/adapters/turn-pictures.mjs';
import { recordPatch } from '../server/review-picture-record.mjs';
import { ask, checks, forgotten, hostRead, names, open, promised, reads, replies, roomOf, turnsUpTo } from './review-pictures-asks-room.mjs';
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

test('#2903 every reread of pictures a reader lost starts a turn with them, however many there were', async () => {
  const f = await roomOf(undefined);
  for (let i = 0; i < 14; i++) {
    forgotten(f);
    assert.deepEqual((await reads(f)).turns, [[], ['chart.png']], `reread ${i + 1}`);
  }
  assert.deepEqual(open(f), []);
});

test('#2903 pictures that can’t be read start no turn after turn: the room goes quiet, and the ask stands', async () => {
  const f = await roomOf(undefined);
  const before = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    for (const d of fs.readdirSync(f.root, { recursive: true, withFileTypes: true }))
      if (d.isFile() && d.parentPath.includes('/data/reviews/')) fs.rmSync(`${d.parentPath}/${d.name}`);
    await hostRead(f);
    replies(f, 20);
    c.text('Read.');
  });
  await turnsUpTo(f, before + 20);
  assert.deepEqual(f.turnsOf('alpha').slice(before).map(names), [[], []], 'the turn that read, and one that tried again');
  assert.deepEqual(open(f), ['chart.png'], 'its next turn, whatever starts it, tries again');
});

/**
 * What each turn carried once alpha read these reviews and its next turns lost some pictures as they were sent: all, or
 * those named. @param {any} f @param {string[]} ids @param {string[]} [lost] @param {number} [turns]  played at most
 */
async function losing(f, ids, lost, turns = 20) {
  const before = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    for (const id of ids) await hostRead(f, f.sa, { id });
    for (let i = 0; i < turns; i++)
      f.adapter.queue('alpha', async (/** @type {any} */ next) => {
        const batch = f.turnsOf('alpha').at(-1).message.pictures;
        for (const g of batch?.given ?? []) if (!lost || lost.includes(g.name)) missed(batch, g);
        next.text('Looked.');
      });
    c.text('Read.');
  });
  await turnsUpTo(f, before + turns + 1);
  return f.turnsOf('alpha').slice(before).map(names);
}
const BIG = { 'a.png': sized(1_400_000, 1), 'b.png': sized(1_400_000, 2) }; // one turn has room for one of them

test('#2903 pictures lost each time they’re sent start no more turns once none is lost for the first time, in one review or two', async () => {
  const one = await roomOf(BIG);
  assert.deepEqual(await losing(one, ['viz']), [[], ['a.png'], ['b.png'], ['a.png']]);
  assert.deepEqual(open(one), ['a.png', 'b.png'], 'the ask stands');
  const two = await roomOf(BIG, { perReview: 1 });
  assert.deepEqual(await losing(two, ['viz', 'viz-2']), [[], ['a.png'], ['b.png'], ['a.png']]);
});

test('#2903 a picture lost each time it’s sent keeps no other waiting', async () => {
  const f = await roomOf(BIG);
  assert.deepEqual(await losing(f, ['viz'], ['a.png']), [[], ['a.png'], ['b.png'], ['a.png']]);
  assert.deepEqual(open(f), ['a.png'], 'only the one that was lost is owed');
});

test('#2903 a picture that was lost and can be read again isn’t kept waiting by one that can’t', async () => {
  const f = await roomOf(BIG);
  assert.deepEqual(await losing(f, ['viz'], undefined, 3), [[], ['a.png'], ['b.png'], ['a.png']]);
  assert.deepEqual((await losing(f, [], ['a.png'], 1))[0], ['b.png'], 'b.png was lost longer ago than a.png');
  assert.deepEqual(open(f), ['a.png']);
});

test('#2903 a turn that lost only pictures no read asked for starts no other', async () => {
  const f = await roomOf(BIG, { perReview: 1 });
  const before = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    await hostRead(f);
    c.text('Read.');
    f.adapter.queue('alpha', async (/** @type {any} */ next) => {
      const batch = f.turnsOf('alpha').at(-1).message.pictures;
      const se = f.rt.store.pending.session(f.sa.id);
      // As if the picture it lost weren’t the one the ask owes, which had no room.
      const [id, r] = Object.entries(se.reviewPictures).find(([, x]) => x.ask?.names.length);
      const held = r.held.map((/** @type {any} */ h) => ({ ...h, carried: ['x.png'], later: r.ask.names }));
      f.rt.sessions.update(f.sa.id, () => ({ reviewPictures: { ...se.reviewPictures, [id]: { ...r, held } } }));
      missed(batch, { ...batch.given[0], name: 'x.png' });
      next.text('Looked.');
    });
    replies(f, 5);
  });
  await turnsUpTo(f, before + 6);
  assert.equal(f.turnsOf('alpha').length - before, 2);
});
