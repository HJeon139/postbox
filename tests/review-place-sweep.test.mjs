// #2213: where a revision puts a comment is one rule, for a sent thread on the server and a draft on the page, over the
// diff the page draws. The reviews' repros, then a sweep of random edits that know where each line truly went
// (review-true-lines.mjs): both sides agree, and a comment is on its own line's words, never on another's like them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepReviewThreads } from '../server/review-comments.mjs';
import { diffLines } from '../shared/line-diff.mjs';
import { quoteOf } from '../shared/review-comments.mjs';
import { followLines, keptLines } from '../shared/review-follow.mjs';
import { commentsOn, random, revised, textOf, trueAt } from './review-true-lines.mjs';

/** Where the server puts each comment as @critic’s sent threads, and the page as drafts. @param {any[]} cs */
function bothPlaces(/** @type {string[]} */ was, /** @type {string[]} */ now, cs) {
  const [from, to] = [was.join('\n'), now.join('\n')];
  const threads = cs.map((c, i) => ({ id: `critic-${i}`, status: 'open', ...c, comments: [{ author: '@critic', text: 'x' }] }));
  const existing = { handle: 'author', revision: 1, reviews: [{ threads: threads.map((t) => t.id) }], block: { content: from, threads } };
  const sent = keepReviewThreads(existing, { content: to }).threads;
  const place = (/** @type {any} */ c) => [c.line, c.col, c.endLine, c.endCol];
  return {
    server: sent.map((/** @type {any} */ t) => (t.outdated ? null : place(t))),
    page: followLines(cs, from, to).map((/** @type {any} */ c) => (c.moved ? null : place(c))),
  };
}
const line = (/** @type {number} */ n) => ({ line: n });
/** A comment on words of a line. @param {string[]} lines */
const onWords = (lines, /** @type {number} */ n, /** @type {string} */ quote) => {
  const col = lines[n - 1].lastIndexOf(quote) + 1;
  return { line: n, col, endLine: n, endCol: col + quote.length - 1, quote };
};

test('#2213 a quote that’s there more than once stays on its own line where the diff keeps it, sent or draft', () => {
  const was = ['## Costs', 'The budget is one.'];
  const { server, page } = bothPlaces(was, ['## Summary', 'The budget is small.', ...was], [onWords(was, 2, 'budget')]);
  assert.equal(server[0]?.[0], 4);
  assert.deepEqual(server, page);
});

test('#2213 a block moved whole takes a sent comment and a draft alike', () => {
  const filler = Array.from({ length: 30 }, (_v, i) => `f${i}`);
  const { server, page } = bothPlaces(['Head.', 'One.', ...filler], [...filler, 'Head.', 'One.'], [line(2)]);
  assert.equal(server[0]?.[0], 32);
  assert.deepEqual(server, page);
});

for (const n of [1_990, 2_800, 5_000])
  test(`#2213 one line added at the top of ${n.toLocaleString('en-US')} lines, half of them repeated, outdates no comment`, () => {
    const was = Array.from({ length: n }, (_v, i) => (i % 2 ? '}' : `line ${i}`));
    const kept = keptLines(was, ['New.', ...was]);
    assert.equal(
      was.findIndex((_x, i) => kept.get(i + 1) !== i + 2),
      -1,
    );
  });

test('#2213 past the diff’s budget, edits at both ends and in the middle keep every line around them', () => {
  const was = Array.from({ length: 4_000 }, (_v, i) => (i % 4 ? '  }' : `line ${i}`));
  const now = ['New.', ...was.slice(0, 1_500), 'Added.', '  }', ...was.slice(1_501), 'End.'];
  const kept = keptLines(was, now);
  assert.equal(was.filter((_x, i) => !kept.has(i + 1)).length, 1, 'only the line taken out');
});

/** A table of tasks, as a plan has. @param {number} n @param {string} quarter */
const table = (n, quarter) => [
  '| Task | Quarter | State |',
  '|---|---|---|',
  ...Array.from({ length: n }, (_v, i) => `| Task ${i + 1} | ${quarter} | Pending |`),
];

test('#2213 a quote in a run of lines that all change stays on its own line’s, sent or draft, with lines added or dropped in it too', () => {
  const was = table(14, 'Q3');
  const on = (/** @type {number} */ task) => onWords(was, task + 2, 'Pending');
  const rows = table(14, 'Q4');
  const added = rows.toSpliced(5, 0, '| Task 3b | Q4 | Pending |', '| Task 3c | Q4 | Pending |');
  for (const [what, now, line] of /** @type {[string, string[], number][]} */ ([
    ['every row changed', rows, 14],
    ['two rows added among them', added, 16],
    ['a row dropped among them', rows.toSpliced(4, 1), 13],
  ])) {
    const { server, page } = bothPlaces(was, now, [on(12)]);
    assert.equal(server[0]?.[0], line, what);
    assert.deepEqual(server, page, what);
    // A draft on the line itself goes to what it became, marked.
    const [c] = followLines([{ line: 14 }], was.join('\n'), now.join('\n'));
    assert.deepEqual([c.line, c.moved], [line, true], what);
  }
});

test('#2213 a quote there twice on a line stays the one it was as the line changes before and after it', () => {
  const was = ['The budget is checked, and the budget is shown.', 'A budget.'];
  const now = ['Each budget is now checked, and the budget is shown daily.', 'A budget.'];
  const both = [onWords(was, 1, 'budget'), { line: 1, col: 5, endLine: 1, endCol: 10, quote: 'budget' }];
  assert.deepEqual(
    bothPlaces(was, now, both).server.map((/** @type {any} */ at) => at?.[1]),
    [37, 6],
  );
});

test('#2213 which of two on one line is told by what changed before it, not by the nearest column', () => {
  const { server } = bothPlaces(
    ['x ab ab', 'ab'],
    ['now then, x ab ab', 'ab'],
    [onWords(['x ab ab'], 1, 'ab'), { line: 1, col: 3, endLine: 1, endCol: 4, quote: 'ab' }],
  );
  assert.deepEqual(
    server.map((/** @type {any} */ at) => at?.[1]),
    [16, 13],
  );
});

test('#2213 a run reworded whole, with no word in common, pairs in order', () => {
  const places = followLines([{ line: 2 }, { line: 3 }, { line: 4 }], 'Top.\none\ntwo\nthree\nEnd.', 'Top.\nalpha\nbeta\ngamma\nEnd.');
  assert.deepEqual(
    places.map((c) => c.line),
    [2, 3, 4],
  );
});

test('#2213 a quote goes with a line moved on its own, known whole or by its own words, but not to a line that only shares one', () => {
  const filler = Array.from({ length: 30 }, (_v, i) => `f${i}`);
  // Its words are all on other lines too, but the line whole is there once.
  const whole = ['one budget', 'two budget', 'one two budget', ...filler];
  assert.equal(bothPlaces(whole, whole.toSpliced(2, 1).concat('one two budget'), [onWords(whole, 3, 'budget')]).server[0]?.[0], 33);
  // Moved and changed: “Zed” is on no other line.
  const named = ['Zed has the budget now', 'a budget', ...filler];
  assert.equal(bothPlaces(named, [...named.slice(1), 'Zed has the budget today'], [onWords(named, 1, 'budget')]).server[0]?.[0], 32);
  // “Zed” went to a line about something else: the quote stays with what its line became.
  const was = ['Zed budget', 'a budget', ...filler];
  const shared = ['the budget', ...was.slice(1), 'Zed likes a long walk by the river, far from any budget at all'];
  assert.equal(bothPlaces(was, shared, [onWords(was, 1, 'budget')]).server[0]?.[0], 1);
});

test('#2213 past the pairs a diff compares, a run’s lines pair by their place in it', () => {
  const was = Array.from({ length: 700 }, () => 'old words here');
  const now = Array.from({ length: 700 }, () => 'new words there');
  const places = followLines([{ line: 1 }, { line: 350 }, { line: 700 }], was.join('\n'), now.join('\n'));
  assert.deepEqual(
    places.map((c) => c.line),
    [1, 350, 700],
  );
});

test('#2213 a draft on lines gone from the end goes to the last line', () => {
  const [c] = followLines([{ line: 3 }], 'One.\nTwo.\nThree.', 'One.\nTwo.');
  assert.deepEqual([c.line, c.moved], [2, true]);
});

test('#2213 over random edits, a comment goes to its own line’s words, and to another line only where that reads the same', () => {
  const tally = { right: 0, other: 0, outdated: 0 };
  for (const [size, runs] of [
    [14, 2_500],
    [40, 700],
    [120, 100],
  ])
    for (let seed = 0; seed < runs; seed++) {
      const r = random(size * 100_003 + seed);
      const { kind, lines: was } = textOf(r, size);
      const { how, now } = revised(r, was, kind);
      const cs = Array.from({ length: 6 }, () => 1 + r(size)).flatMap((n) => commentsOn(was, n));
      const [old, next] = [was.map((l) => l.t), now.map((l) => l.t)];
      const { server, page } = bothPlaces(old, next, cs);
      const what = `${kind}, ${how}: size ${size}, seed ${seed}`;
      assert.deepEqual(server, page, what);
      const drawn = new Map(diffLines(old, next).flatMap((/** @type {any} */ x) => (x.kind === 'same' ? [[x.o, x.n]] : [])));
      const times = (/** @type {string[]} */ ls, /** @type {string} */ t) => ls.filter((x) => x === t).length;
      for (const [i, c] of cs.entries()) {
        const at = server[i];
        const truth = trueAt(c, was, now);
        if (drawn.has(c.line)) assert.equal(at?.[0], drawn.get(c.line), `${what}: where the diff is drawn to keep it`);
        // Never on other words.
        if (at)
          assert.equal(c.quote ? quoteOf(next, { line: at[0], col: at[1], endLine: at[2], endCol: at[3] }) : next[at[0] - 1], c.quote ?? old[c.line - 1], what);
        if (!truth) continue;
        if (at && at[0] === truth.line && (!c.quote || at[1] === truth.col)) tally.right++;
        else {
          // No rule can tell its line from one that reads exactly as it did, or as it does now.
          const twin =
            times(old, old[c.line - 1]) > 1 ||
            times(next, next[truth.line - 1]) > 1 ||
            times(next, old[c.line - 1]) > Number(next[truth.line - 1] === old[c.line - 1]);
          // A line comment doesn’t follow a line moved on its own (decision 9): that is outdated, never elsewhere.
          assert.ok(at ? twin : c.quote === undefined, `${what}: ${JSON.stringify(c)} is at ${JSON.stringify(at)}, and truly at ${JSON.stringify(truth)}`);
          tally[at ? 'other' : 'outdated']++;
        }
      }
    }
  assert.ok(tally.right > 20_000, JSON.stringify(tally));
  assert.ok(tally.other < tally.right / 40, JSON.stringify(tally));
});

test('#2213 past the diff’s budget, the server’s places, the page’s and the drawn diff agree', () => {
  for (let seed = 0; seed < 6; seed++) {
    const r = random(260_000 + seed);
    const { kind, lines: was } = textOf(r, 2_600);
    const { now } = revised(r, was, kind);
    const cs = Array.from({ length: 12 }, () => 1 + r(was.length)).flatMap((n) => commentsOn(was, n));
    const { server, page } = bothPlaces(
      was.map((l) => l.t),
      now.map((l) => l.t),
      cs,
    );
    assert.deepEqual(server, page, `seed ${seed}`);
  }
});

test('#2213 the whole diff has one budget: a long text of many changed stretches is placed in well under a second', () => {
  // 40 stretches of 1,900 alike lines, each changed at both ends, so each alone is within the budget and all are not.
  const was = Array.from({ length: 76_000 }, (_v, i) => (i % 1_900 ? ['}', 'a'][i % 2] : `own ${i}`));
  const now = was.map((t, i) => (i % 1_900 === 5 || i % 1_900 === 1_890 ? 'changed' : t));
  const t0 = performance.now();
  const kept = keptLines(was, now);
  const ms = performance.now() - t0;
  assert.ok(ms < 1_000, `${Math.round(ms)} ms`);
  assert.ok(kept.size > 75_000, `${kept.size} of 76,000 lines kept`);
});

test('#2213 a long text of alike lines only is diffed by its edits: every row is in order, and few edits lose few lines', () => {
  for (let seed = 0; seed < 25; seed++) {
    const r = random(9_000 + seed);
    const was = Array.from({ length: 2_500 + r(2_000) }, () => ['}', '', 'a'][r(3)]);
    const now = [...was];
    let touched = 0;
    for (let k = 1 + r(12); k > 0; k--) {
      const [drop, add] = [r(4), r(4)];
      now.splice(r(now.length + 1), drop, ...Array.from({ length: add }, () => ['}', '', 'a', 'new'][r(4)]));
      touched += drop;
    }
    const rows = diffLines(was, now);
    const of = (/** @type {'o' | 'n'} */ side) => rows.filter((x) => x[side] !== undefined);
    assert.deepEqual(
      of('o').map((x) => x.o),
      was.map((_t, i) => i + 1),
      `seed ${seed}: each old line once, in order`,
    );
    assert.deepEqual(
      of('n').map((x) => [x.n, x.t]),
      now.map((t, i) => [i + 1, t]),
      `seed ${seed}: each new line once, in order`,
    );
    const same = rows.filter((x) => x.kind === 'same');
    assert.ok(
      same.every((x) => was[/** @type {number} */ (x.o) - 1] === x.t),
      `seed ${seed}`,
    );
    assert.ok(same.length >= was.length - touched, `seed ${seed}: ${same.length} of ${was.length} kept, ${touched} taken out`);
  }
});

test('#2213 two long texts with nothing to anchor them and too many edits are drawn as replaced, in well under a second', () => {
  const r = random(7);
  const text = () => Array.from({ length: 60_000 }, () => ['}', '', 'a', 'b'][r(4)]);
  const t0 = performance.now();
  const rows = diffLines(text(), text());
  const ms = performance.now() - t0;
  assert.ok(ms < 1_000, `${Math.round(ms)} ms`);
  assert.ok(rows.length > 60_000);
});

test('#2213 a small change after stretches that spent both budgets is still diffed', () => {
  // 2,000 lines by 2,000, changed at both ends: every cell there is.
  const square = (/** @type {string} */ end) => [`${end}1`, ...Array.from({ length: 1_998 }, (_v, i) => ['p', 'q'][i % 2]), `${end}2`, 'First.'];
  const r = random(11);
  const big = () => Array.from({ length: 60_000 }, () => ['}', '', 'a', 'b'][r(4)]);
  const was = [...square('old'), ...big(), 'Own line.', 'a', 'a', '}', '}'];
  const kept = keptLines(was, [...square('new'), ...big(), 'Own line.', '}', 'a', 'a', '}']);
  const own = was.indexOf('Own line.') + 1;
  assert.ok(kept.has(own), 'the line of its own anchors it');
  assert.equal([1, 2, 3, 4].map((k) => own + k).filter((n) => kept.has(n)).length, 3, 'and three of the four after it are kept');
});
