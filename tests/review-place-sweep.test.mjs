// #2213: where a revision puts a comment is one rule, for a sent thread on the server and a draft on the page, over the
// diff the page draws. The Integrator's repros, then a sweep of random edits, small and past the diff's budget: each
// comment's place is the same on both sides and is on its own text, and one line added loses no comment.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepReviewThreads } from '../server/review-comments.mjs';
import { diffLines } from '../shared/line-diff.mjs';
import { quoteOf } from '../shared/review-comments.mjs';
import { followLines, keptLines } from '../shared/review-follow.mjs';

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

/** A repeatable source of numbers under n (mulberry32). @param {number} seed */
const random = (seed) => {
  let a = seed;
  return (/** @type {number} */ n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
};
const WORDS = ['}', '', 'return null;', 'the budget is one', 'x the budget', 'the budget or the budget'];
/** A text of size lines, a third of them its own. */
const textOf = (/** @type {(n: number) => number} */ r, /** @type {number} */ size) =>
  Array.from({ length: size }, (_v, i) => (r(3) ? WORDS[r(WORDS.length)] : `own ${i} the budget`));
/** That text after a few edits: lines added, dropped, changed, and a block moved. */
function edited(/** @type {(n: number) => number} */ r, /** @type {string[]} */ was) {
  const now = [...was];
  for (let k = 1 + r(5); k > 0; k--) {
    const at = r(now.length + 1);
    const kind = r(4);
    if (kind === 0) now.splice(at, 0, ...textOf(r, 1 + r(4)));
    else if (kind === 1) now.splice(at, 1 + r(4));
    else if (kind === 2 && at < now.length) now[at] = `${now[at]} changed ${k}`;
    else now.splice(r(now.length + 1), 0, ...now.splice(at, 1 + r(6)));
  }
  return now.length ? now : [''];
}

test('#2213 over random edits, a sent comment, a sent quote and a draft have one place, on their own text', () => {
  for (const [size, runs] of [
    [12, 3_000],
    [80, 300],
    [2_600, 6],
  ])
    for (let seed = 0; seed < runs; seed++) {
      const r = random(size * 100_003 + seed);
      const was = textOf(r, size);
      const now = edited(r, was);
      const cs = Array.from({ length: 12 }, () => 1 + r(size)).flatMap((n) => [line(n), ...(was[n - 1].includes('budget') ? [onWords(was, n, 'budget')] : [])]);
      const { server, page } = bothPlaces(was, now, cs);
      const what = `size ${size}, seed ${seed}`;
      assert.deepEqual(server, page, what);
      const drawn = new Map(diffLines(was, now).flatMap((/** @type {any} */ x) => (x.kind === 'same' ? [[x.o, x.n]] : [])));
      for (const [i, c] of /** @type {[number, any][]} */ ([...cs.entries()])) {
        const at = server[i];
        // A line the page draws as kept keeps its comment, there; and no comment is ever on other text.
        if (drawn.has(c.line)) assert.equal(at?.[0], drawn.get(c.line), what);
        if (!at) continue;
        const there = 'quote' in c ? quoteOf(now, { line: at[0], col: at[1], endLine: at[2], endCol: at[3] }) : now[at[0] - 1];
        assert.equal(there, 'quote' in c ? c.quote : was[c.line - 1], what);
      }
    }
});
