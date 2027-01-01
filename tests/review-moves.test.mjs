// Where a review’s threads go as its text changes (#2217; designs/review-cases.md, rows 5.7 and 5.9), through its journal:
// a thread finished and opened again after any revisions is where placing it at each of them would put it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allKept } from '../server/review-kept-runs.mjs';
import { keptLine, reopen } from '../server/review-moves.mjs';
import { placedIn } from '../server/review-place.mjs';
import { reopened } from '../server/review-reopen.mjs';
import { linesBetween, workingThreads } from '../server/review-working.mjs';
import { quoteOf } from '../shared/review-comments.mjs';
import { places } from '../shared/review-follow.mjs';
import { Disk } from './review-store-disk.mjs';
import { AT, add, room, starts } from './review-store-fixture.mjs';
import { commentsOn, random, revised, textOf } from './review-true-lines.mjs';
import { tempDir } from './temp-dirs.mjs';

const dir = tempDir('pb-review-moves-');
/** A review whose texts are given one by one, on a disk in memory. @param {string | undefined} text */
async function review(text) {
  const { store, reviews } = await room(dir, { io: new Disk(() => 0) });
  let [revision, now] = [1, text];
  const block = (/** @type {string | undefined} */ content) => ({ format: content === undefined ? 'app' : 'markdown', content });
  /**
   * A change as a rule makes one (server/review-change.mjs): it gets the open threads and those it names, and gives them
   * back as they’d be, on the text it revises to, if it does. @param {string[]} ids @param {(thread: any) => any} rule @param {{ to?: string }} [revises]
   */
  async function change(ids, rule, revises) {
    /** @type {any[]} */
    let lines = [];
    const next = revises ? { revision: revision + 1, content: revises.to } : { revision, content: now };
    await reviews.change(...AT, async ({ index, words, keptSince }) => {
      const before = await workingThreads(index, ids, { revision, content: now, keptSince: (after) => keptSince(after, revision) }, words);
      const placed = revises ? before.map(placedIn({ revision, block: block(now) }, block(revises.to))) : before;
      const after = placed.map((t) => (ids.includes(t.id) ? rule(t) : t));
      lines = [...(revises ? [keptLine(next.revision, now, revises.to)] : []), ...linesBetween(before, after, next)];
      return { lines };
    });
    [revision, now] = [next.revision, next.content];
    return lines;
  }
  const resolved = (/** @type {any} */ t) => ({ ...t, status: 'resolved' });
  return {
    store,
    start: (/** @type {string} */ id, /** @type {any} */ p) => add(reviews, starts(id, 'x', { p, on: revision })),
    revise: (/** @type {string | undefined} */ to) => change([], (t) => t, { to }),
    resolve: (/** @type {string[]} */ ...ids) => change(ids, resolved),
    reviseAndResolve: (/** @type {string} */ to, /** @type {string[]} */ ...ids) => change(ids, resolved, { to }),
    reopen: (/** @type {string[]} */ ...ids) => change(ids, (t) => reopened(t, now)),
    /** A thread as it is. @param {string} id @returns {Promise<any>} */
    async thread(id) {
      return (await this.threads()).get(id);
    },
    /** Every thread as it is, without its comments. @returns {Promise<Map<string, any>>} */
    async threads() {
      const found = new Map();
      await reviews.change(...AT, ({ index }) => {
        for (const { comments: _c, ...t } of index.threads.values()) found.set(t.id, { ...t });
        return null;
      });
      return found;
    },
  };
}

test('#2217 over random revisions, a line comment finished and opened again any number of times is where placing it at each would put it, or has its old text', async () => {
  const tally = { back: 0, gone: 0, twice: 0 };
  for (let seed = 0; seed < 200; seed++) {
    const r = random(seed);
    const { kind, lines } = textOf(r, 4 + r(25));
    let now = lines;
    let text = now.map((l) => l.t).join('\n');
    const on = await review(text);
    const ids = lines.map((_l, i) => `t${i + 1}`);
    for (const [i, id] of ids.entries()) await on.start(id, { line: i + 1 });
    // Where placing each at every revision puts it, or null from the first that took its line.
    let want = new Map(ids.map((id, i) => [id, /** @type {{ line: number } | null} */ ({ line: i + 1 })]));
    const opened = new Map(ids.map((id) => [id, 0]));
    const last = 2 + r(7);
    for (let k = 1; k <= last; k++) {
      if (k > 1) {
        now = r(4) && now.length > 4 ? revised(r, now, kind).now : now.slice(0, 4 + r(now.length));
        const to = now.map((l) => l.t).join('\n');
        await on.revise(to);
        const { at } = places(text, to);
        want = new Map([...want].map(([id, place]) => [id, place && at(place)]));
        text = to;
      }
      const is = await on.threads();
      const open = ids.filter((id) => is.get(id).status === 'open');
      await on.resolve(...open.filter(() => !r(3)));
      const back = ids.filter((id) => !open.includes(id) && (k === last || !r(3)));
      await on.reopen(...back);
      const after = await on.threads();
      for (const id of back) {
        const { status, place, old, on: revision } = after.get(id);
        const line = want.get(id)?.line;
        const why = `seed ${seed}, ${id}, revision ${k}`;
        opened.set(id, /** @type {number} */ (opened.get(id)) + 1);
        assert.equal(status, 'open', why);
        if (line) assert.deepEqual([place, old, revision], [{ line }, null, k], why);
        else assert.ok(Array.isArray(old), `${why}: on line ${place.line} with no sign`);
        tally[line ? 'back' : 'gone']++;
      }
    }
    tally.twice += [...opened.values()].filter((n) => n > 1).length;
  }
  assert.ok(tally.back > 1_000 && tally.gone > 1_000 && tally.twice > 500, JSON.stringify(tally));
});

test('#2217 over random revisions, a quote opens again on its own words, or with its old text', async () => {
  const tally = { back: 0, gone: 0 };
  for (let seed = 0; seed < 300; seed++) {
    const r = random(seed);
    const { kind, lines } = textOf(r, 4 + r(25));
    const on = await review(lines.map((l) => l.t).join('\n'));
    const quotes = lines.flatMap((_l, i) => commentsOn(lines, i + 1)).filter((c) => c.quote);
    const two = lines.slice(0, 2).map((l) => l.t);
    quotes.push({ line: 1, col: 1, endLine: 2, endCol: two[1].length, quote: two.join('\n') });
    for (const [i, p] of quotes.entries()) await on.start(`t${i}`, p);
    const ids = quotes.map((_q, i) => `t${i}`);
    await on.resolve(...ids);
    let now = lines;
    for (let n = 1 + r(4); n > 0; n--) await on.revise((now = revised(r, now, kind).now).map((l) => l.t).join('\n'));
    await on.reopen(...ids);
    for (const id of ids) {
      const { place, old } = await on.thread(id);
      if (old === null)
        assert.equal(
          quoteOf(
            now.map((l) => l.t),
            place,
          ),
          place.quote,
          `seed ${seed}, ${id}`,
        );
      tally[old === null ? 'back' : 'gone']++;
    }
  }
  assert.ok(tally.back > 1_000 && tally.gone > 500, JSON.stringify(tally));
});

const quote = { line: 2, col: 5, endLine: 2, endCol: 10, quote: 'budget' };

test('#2217 a quote there twice opens again on its own line if every revision kept it, and else with its old text', async () => {
  const on = await review('Top.\nThe budget is one.\nA budget.');
  await on.start('t1', quote);
  await on.resolve('t1');
  await on.revise('New.\nTop.\nThe budget is one.\nA budget.');
  await on.reopen('t1');
  let t = await on.thread('t1');
  assert.deepEqual([t.place, t.old, t.on], [{ ...quote, line: 3, endLine: 3 }, null, 2]);
  await on.resolve('t1');
  await on.revise('New.\nTop.\nThe budget is two.\nA budget.');
  await on.reopen('t1');
  t = await on.thread('t1');
  assert.deepEqual([t.place.line, t.old], [3, ['New.\nTop.\nThe budget is one.\nA budget.', 2]]);
});

test('#2217 a quote on two lines, there twice, opens again where its line was kept only if both are still there', async () => {
  const p = { line: 1, col: 1, endLine: 2, endCol: 2, quote: 'a\r\nb1' };
  const twice = 'a\r\nb1\r\na\r\nb1';
  const on = await review(twice);
  await on.start('t1', p);
  await on.resolve('t1');
  await on.revise(`New.\r\n${twice}`);
  await on.reopen('t1');
  let t = await on.thread('t1');
  assert.deepEqual([t.place, t.old], [{ ...p, line: 2, endLine: 3 }, null]);
  await on.resolve('t1');
  await on.revise('New.\r\na\r\nz\r\na\r\nb1\r\na\r\nb1');
  await on.reopen('t1');
  t = await on.thread('t1');
  // Its first line is kept on line 2, with another under it.
  assert.deepEqual([t.place.line, t.old], [2, ['New.\na\nb1\na\nb1', 1]]);
});

test('#2217 a thread whose text went keeps the line it had, past the end too, as the text changes, until its quote is back', async () => {
  const on = await review('Top.\nThe budget is one.\nMore.');
  await on.start('t1', quote);
  await on.start('t2', { line: 3 });
  const [kept, went] = await on.revise('Top.');
  assert.deepEqual(kept, { k: 'r', r: 2, kept: [[1, 1, 1]] });
  assert.deepEqual(went.ch, [
    ['t1', { s: 'outdated', on: 1, x: ['Top.\nThe budget is one.\nMore.', 1] }],
    ['t2', { s: 'outdated', on: 1, x: ['Top.\nThe budget is one.\nMore.', 2] }],
  ]);
  await on.reopen('t1', 't2');
  assert.deepEqual([(await on.thread('t1')).place.line, (await on.thread('t2')).place.line], [2, 3]);
  assert.equal((await on.revise('A line.\nTop.')).length, 1, 'no thread is placed');
  await on.resolve('t1');
  let t = await on.thread('t1');
  assert.deepEqual([t.old, t.on], [['Top.\nThe budget is one.\nMore.', 1], 1], 'it keeps the old text it had');
  await on.revise('A line.\nTop.\nOne budget.');
  await on.reopen('t1');
  t = await on.thread('t1');
  assert.deepEqual([t.place.line, t.place.col, t.old], [3, 5, null]);
});

test('#2217 a revision that changes no text keeps every line, and one between a text and an app keeps none', async () => {
  const on = await review('One.\nTwo.');
  await on.start('t1', { line: 2 });
  assert.deepEqual(await on.revise('One.\nTwo.'), [{ k: 'r', r: 2, kept: [[1, 1, 2]] }]);
  assert.deepEqual(await on.revise(undefined), [
    { k: 'r', r: 3, kept: [] },
    { k: 's', r: 3, ch: [['t1', { s: 'outdated', on: 2, x: ['One.\nTwo.', 1] }]] },
  ]);
  await on.start('t2', { anchor: 'chart' });
  await on.start('t3', { anchor: 'legend' });
  await on.resolve('t2');
  await on.revise(undefined);
  await on.reopen('t2');
  const back = await on.thread('t2');
  assert.deepEqual([back.place, back.old], [{ anchor: 'chart' }, null], 'still an app’s review');
  await on.resolve('t2');
  const [kept, went] = await on.revise('One.\n');
  assert.deepEqual([kept.kept, went.ch], [[], [['t3', { s: 'outdated', on: 4, x: ['legend', 0] }]]]);
  await on.reopen('t2');
  assert.deepEqual((await on.thread('t2')).old, ['chart', 0]);
});

test('#2217 a comment on a text with no line stays where it is as the text changes, and is there again once it’s reopened', async () => {
  const on = await review('One.\nTwo.');
  await on.start('whole', {});
  await on.start('named', { anchor: 'the budget' });
  await on.start('done', {});
  await on.start('done too', { anchor: 'the budget' });
  await on.resolve('done', 'done too');
  for (const [n, to] of ['One.\nTwo.\nThree.', 'All of it is new.', undefined].entries()) {
    await on.revise(to);
    const is = await on.threads();
    // A change of format takes what every comment was on (designs/review-cases.md, row 6.24).
    const kept = to === undefined ? 'outdated' : 'open';
    assert.deepEqual([is.get('whole').status, is.get('named').status], [kept, kept], `revision ${n + 2}`);
    if (to === undefined) continue;
    await on.reopen('done', 'done too');
    for (const id of ['done', 'done too'])
      assert.deepEqual([(await on.thread(id)).status, (await on.thread(id)).old], ['open', null], `${id}, revision ${n + 2}`);
    await on.resolve('done', 'done too');
  }
});

test('#2217 a thread resolved in the same change as a revision has its place and its text on the new one', async () => {
  const on = await review('Top.\nThe budget is one.\nMore.');
  await on.start('t1', quote);
  await on.start('t2', { line: 3 });
  await on.reviseAndResolve('New.\nTop.\nThe budget is one.', 't1', 't2');
  const is = await on.threads();
  assert.deepEqual([is.get('t1').place.line, is.get('t1').on, is.get('t1').old], [3, 2, ['New.\nTop.\nThe budget is one.', 2]]);
  assert.deepEqual([is.get('t2').status, is.get('t2').on, is.get('t2').old], ['resolved', 1, ['Top.\nThe budget is one.\nMore.', 2]], 'its text went');
  await on.reopen('t1');
  assert.deepEqual([(await on.thread('t1')).place.line, (await on.thread('t1')).old], [3, null]);
});

test('#2217 a thread opens with its old text when the journal lost what a revision kept', async () => {
  const thread = /** @type {any} */ ({ place: { line: 1 }, on: 1, old: ['One.', 0] });
  assert.deepEqual(reopen(thread, 3, 'One.', null), { s: 'open' });
  assert.deepEqual(reopen(thread, 3, 'One.', [[[1, 1, 1]], [[1, 1, 1]]]), { s: 'open', p: { line: 1 }, on: 3, x: null });
  const { store, reviews } = await room(dir, { io: new Disk(() => 0) });
  await add(reviews, { k: 'r', r: 2, kept: [[1, 1, 1]] }, { k: 'r', r: 4, kept: [[1, 2, 1]] });
  await reviews.change(...AT, async ({ keptSince }) => {
    // Revision 3 wrote none, as an app’s new code doesn’t: it changed no text.
    const all = [[1, 1, Number.MAX_SAFE_INTEGER]];
    assert.deepEqual([await keptSince(1, 2), await keptSince(1, 4), await keptSince(4, 4)], [[[[1, 1, 1]]], [[[1, 1, 1]], all, [[1, 2, 1]]], []]);
    assert.equal(allKept([[[1, 1, 1]], undefined], 1), null, 'unless the journal lost lines, which may be its');
    return null;
  });
  await store.close();
});

test('#2217 a change of more threads than one line holds writes at most 500 in each', () => {
  const before = Array.from({ length: 1_700 }, (_v, i) => ({ id: `t${i}`, status: 'open', line: 1 + (i % 3), comments: [{ author: '@critic', text: 'x' }] }));
  const after = before.map((t) => ({ ...t, line: t.line + 1 }));
  const lines = /** @type {any[]} */ (linesBetween(before, after, { revision: 2, content: 'New.\nOne.\nTwo.\nThree.' }));
  assert.deepEqual(
    lines.map((l) => l.ch.length),
    [500, 500, 500, 200],
  );
});

test('#2217 a thread off its text that one change settles and puts back on it is on it', () => {
  const off = { id: 't1', status: 'open', line: 1, outdated: { revision: 1, excerpt: 'One.', row: 0 }, comments: [{ author: '@critic', text: 'x' }] };
  const { outdated: _o, ...back } = off;
  assert.deepEqual(linesBetween([off], [{ ...back, line: 2 }], { revision: 3, content: 'New.\nOne.' }), [
    { k: 's', r: 3, ch: [['t1', { p: { line: 2 }, on: 3, x: null }]] },
  ]);
});
