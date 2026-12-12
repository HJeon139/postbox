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
/**
 * Whether an old line’s run of changes in a diff’s rows is only lines reworded: the same lines, in order, none added,
 * dropped or moved. @param {any[]} rows @param {number} o @param {any[]} was @param {any[]} now  its lines, with their ids
 */
function onlyReworded(rows, o, was, now) {
  const at = rows.findIndex((x) => x.kind === 'del' && x.o === o);
  if (at < 0) return false;
  const end = rows.findIndex((x, i) => i > at && x.kind === 'same');
  const run = rows.slice(rows.findLastIndex((x, i) => i < at && x.kind === 'same') + 1, end < 0 ? undefined : end);
  const ids = (/** @type {string} */ kind) => run.filter((x) => x.kind === kind).map((x) => (kind === 'del' ? was[x.o - 1].id : now[x.n - 1].id));
  return ids('del').join() === ids('add').join();
}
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

test('#2213 a quote stays in its own row when a word of the row goes to another, as an owner does', () => {
  const was = ['| Task 1 | 2 | Cy | Pending |', '| Task 2 | 5 | Bo | Pending |', '| Task 3 | 1 | Cy | Pending |', '| Task 4 | 3 | Ana | Pending |'];
  const given = was.with(3, '| Task 4 | 3 | Cy | Pending |').with(1, '| Task 2 | 5 | Ana | Pending |');
  const swapped = was.with(3, '| Task 4 | 3 | Bo | Pending |').with(1, '| Task 2 | 5 | Ana | Pending |');
  for (const now of [given, swapped]) {
    const { server, page } = bothPlaces(was, now, [onWords(was, 4, 'Pending'), onWords(was, 2, 'Pending')]);
    assert.deepEqual(
      server.map((/** @type {any} */ at) => at?.[0]),
      [4, 2],
    );
    assert.deepEqual(server, page);
  }
});

test('#2213 a quote goes with a line moved on its own whole; moved and reworded too, it goes to its nearest match within 20 lines, or nowhere', () => {
  const filler = Array.from({ length: 30 }, (_v, i) => `f${i}`);
  // Its words are all on other lines too, but the line whole is there once.
  const whole = ['one budget', 'two budget', 'one two budget', ...filler];
  assert.equal(bothPlaces(whole, whole.toSpliced(2, 1).concat('one two budget'), [onWords(whole, 3, 'budget')]).server[0]?.[0], 33);
  // Both there twice: the nearest is the line that was beside it.
  const was = ['Zed has the budget now', 'a budget', ...filler];
  const moved = [...was.slice(1), 'Zed has the budget today'];
  assert.equal(bothPlaces(was, moved, [onWords(was, 1, 'budget')]).server[0]?.[0], 1);
  // None within 20 lines: outdated.
  const far = ['Zed has the budget now', ...filler, 'a budget'];
  assert.equal(bothPlaces(far, [...far.slice(1), 'Zed has the budget today'], [onWords(far, 1, 'budget')]).server[0], null);
});

test('#2213 a quote gone from its line, there twice elsewhere, follows to a match 20 lines off, above or below, and no farther', () => {
  const on = 50;
  for (const off of [-21, -20, 20, 21]) {
    const was = Array.from({ length: 100 }, (_v, i) => `line ${i + 1}`)
      .with(on - 1, 'own budget')
      .with(on + off - 1, 'a budget')
      .with(off < 0 ? 98 : 0, 'the budget');
    const { server, page } = bothPlaces(was, was.with(on - 1, 'own sum'), [onWords(was, on, 'budget')]);
    assert.equal(server[0]?.[0], Math.abs(off) > 20 ? undefined : on + off, `${off} lines off`);
    assert.deepEqual(server, page);
  }
});

test('#2213 a quote in long runs like it is looked for within 20 lines of its own, in well under a second for 200 threads', () => {
  const quote = `${'-'.repeat(1_999)}|`;
  // One line as long as a draft can be, with the quote at both ends, then the same in many lines.
  for (const was of [
    [`${quote}${'-'.repeat(190_000)}`, quote],
    [quote, ...Array.from({ length: 90 }, () => '-'.repeat(2_000)), quote],
  ]) {
    const on = { line: was.length, col: 1, endLine: was.length, endCol: quote.length, quote };
    const now = was.with(-1, `--${quote}!`);
    const t0 = performance.now();
    const { server } = bothPlaces(
      was,
      now,
      Array.from({ length: 200 }, () => on),
    );
    const ms = performance.now() - t0;
    assert.deepEqual(server.at(-1)?.slice(0, 2), [was.length, 3]);
    assert.ok(ms < 1_000, `${Math.round(ms)} ms`);
  }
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

test('#2213 over random edits, a comment stays on its own line’s words, unless another reads the same, or it’s reworded among lines added, dropped or moved', () => {
  const tally = { right: 0, other: 0, outdated: 0, left: 0 };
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
      const rows = diffLines(old, next);
      const drawn = new Map(rows.flatMap((/** @type {any} */ x) => (x.kind === 'same' ? [[x.o, x.n]] : [])));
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
          // Nor can it always tell a reworded line that moved too, or that had lines like it added or dropped beside it:
          // its quote goes to a match near it, or nowhere. Where a run is only reworded, it’s always right.
          const left = next[truth.line - 1] !== old[c.line - 1] && !onlyReworded(rows, c.line, was, now);
          if (c.quote && left && !twin) {
            tally.left++;
            continue;
          }
          // A line comment doesn’t follow a line moved on its own (decision 9): that is outdated, never elsewhere.
          assert.ok(at ? twin : c.quote === undefined, `${what}: ${JSON.stringify(c)} is at ${JSON.stringify(at)}, and truly at ${JSON.stringify(truth)}`);
          tally[at ? 'other' : 'outdated']++;
        }
      }
    }
  assert.ok(tally.right > 20_000, JSON.stringify(tally));
  assert.ok(tally.other < tally.right / 40 && tally.left < tally.right / 40, JSON.stringify(tally));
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
