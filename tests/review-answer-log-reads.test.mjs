// #2602: what the author, a second tab and a page are told of the person’s answer to a review while it waits for the
// event log’s sync. Each is told what’s been heard: the answer once it is, and never one the log refused
// (designs/architecture/review-threads.md, “The person’s answer waits for the log too”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { servedReview } from '../server/review-route.mjs';
import { answered, closed, logSyncing, sleep } from './review-log-sync-fixture.mjs';
import { BASE, TEXT } from './review-required-fixture.mjs';

/** What a call gives within 50 ms, or null while it still waits. @param {Promise<any>} p */
const soon = (p) => Promise.race([p, sleep(50).then(() => null)]);
/** The person’s send of part n of a send of two, with one comment. @param {any} s @param {number} n */
const part = (s, n) =>
  s.rt.act(
    s.t.id,
    s.item().id,
    'submit',
    { verdict: 'comment', comments: [{ line: 3, text: `Part ${n}?` }], part: { send: 'tab', n, of: 2 } },
    s.item().revision ?? 1,
    null,
  );

test('#2602 the author’s update during an answer’s event log sync waits for it, then gives the answer, not that the person is still sending', async () => {
  const s = await answered();
  const go = s.held();
  const sent = s.answer('And why then?');
  await logSyncing(s);
  const update = s.tools('author').update_block({ block: { ...BASE, content: `${TEXT}\nMore.` } });
  const early = await soon(update);
  assert.equal(early, null, `it waits for the answer to be heard: ${early?.message}`);
  go();
  await sent;
  const r = await update;
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.message, /in parts/);
  assert.match(r.message, /And why then\?/, 'it gives the answer in full');
  await closed(s);
});

test('#2602 a part sent again during its event log sync is answered as in already only once that sync ends', async () => {
  const s = await answered();
  const go = s.held();
  const first = part(s, 1);
  await logSyncing(s);
  const again = part(s, 1);
  assert.equal(await soon(again), null, 'the second tab isn’t told it’s in before the log holds it');
  go();
  assert.equal((await first).ok, true);
  assert.equal((await again).voice, 'That part of the review was in already.');
  await closed(s);
});

test('#2602 a part sent again during an event log sync that fails is refused, as the first is', async (t) => {
  t.mock.method(console, 'error', () => {}); // the store says the fault
  const s = await answered();
  const go = s.held();
  const first = part(s, 1).catch((e) => e);
  await logSyncing(s);
  const again = part(s, 1).catch((e) => e);
  await sleep(50);
  s.control.fail = 'sync';
  go();
  assert.deepEqual([(await first).status, (await again).status], [503, 503], 'neither tab is told its part is in');
  s.control.fail = '';
  await closed(s);
});

for (const ends of ['heard', 'refused'])
  test(`#2602 the review’s page and read_message during an answer’s event log sync give what’s been heard, once it’s ${ends}`, async (t) => {
    t.mock.method(console, 'error', () => {}); // the store says the fault
    const s = await answered();
    const go = s.held();
    const sent = s.answer('And why then?').catch((e) => e);
    await logSyncing(s);
    const page = servedReview(s.rt, s.t.id, s.item().id);
    const read = s.tools('critic').read_message({ id: s.item().id });
    for (const [what, got] of [
      ['page', await soon(page)],
      ['read_message', await soon(read)],
    ])
      assert.ok(!JSON.stringify(got ?? '').includes('And why then?'), `the ${what} doesn’t give words the log may still refuse`);
    if (ends === 'refused') s.control.fail = 'sync';
    go();
    await sent;
    const words = [JSON.stringify(await page), JSON.stringify(await read)].map((text) => text.includes('And why then?'));
    assert.deepEqual(words, ends === 'heard' ? [true, true] : [false, false]);
    s.control.fail = '';
    await closed(s);
  });

test('#2602 a page asked for while the answer’s journal is written waits until the answer is heard, behind it in the review’s queue', async () => {
  const s = await answered();
  const go = s.held();
  const sent = s.answer('And why then?');
  const page = servedReview(s.rt, s.t.id, s.item().id);
  await logSyncing(s);
  const early = await soon(page);
  assert.ok(!JSON.stringify(early ?? '').includes('And why then?'), 'it doesn’t give words the log may still refuse');
  go();
  await sent;
  assert.ok(JSON.stringify(await page).includes('And why then?'), 'it gives them once they’re heard');
  await closed(s);
});
