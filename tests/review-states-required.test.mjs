// Where a review stands, from what its required reviewers said (#2221, designs/review-state.md): rows 3a.8 to 3a.10, 3a.33,
// 3a.35 and 3a.36 to 3a.36d of its cases, read from an item alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERSON } from '../shared/review-comments.mjs';
import {
  awaitsOf,
  othersThreads,
  requiredOf,
  reviewersOf,
  reviewState,
  standing,
  standOf,
  turnOf,
  waitsOn,
  waitsOnPerson,
  withEntry,
} from '../shared/review-states.mjs';

const agent = (/** @type {string} */ who) => ({ handle: who, personaId: who });
const person = (/** @type {string} */ personId) => ({ person: true, personId });
/** A review that requires some, with what was said of it, each [who, verdict, threads, revision]. @param {string[]} who @param {any[][]} said @param {any} [item] */
function saying(who, said, item = {}) {
  const required = who.map((w) => (w === PERSON ? { who: w } : { who: w, handle: w }));
  let it = { kind: 'block', valid: true, handle: 'author', revision: 1, required, asked: {}, block: { id: 'plan', type: 'review', threads: [] }, ...item };
  for (const [by, verdict, threads = [], revision = it.revision] of said) it = { ...it, reviews: withEntry(it, { ...by, verdict, revision, threads }) };
  return it;
}

test('3a.8 to 3a.10 one approval of three leaves it in review; one request for changes rejects it; one that isn’t required changes nothing', () => {
  const three = ['critic', 'perf', 'docs'];
  const one = saying(three, [[agent('critic'), 'approve']]);
  assert.deepEqual([reviewState(one), waitsOn(one), standOf(one).due], ['review', 'agents', ['perf', 'docs']]);
  const no = saying(three, [
    [agent('critic'), 'request_changes', ['c-1']],
    [agent('perf'), 'approve'],
    [agent('docs'), 'approve'],
  ]);
  assert.deepEqual([reviewState(no), waitsOn(no)], ['rejected', 'author']);
  const other = saying(['critic'], [[agent('perf'), 'request_changes', ['p-1']]]);
  assert.deepEqual([reviewState(other), waitsOn(other)], ['review', 'agents']);
  assert.deepEqual(
    reviewersOf(other).map((r) => [r.who, r.verdict, r.required]),
    [
      ['critic', null, true],
      ['perf', 'request_changes', false],
    ],
  );
});

test('3a.33 accepted, a comment leaves it so, and a request for changes rejects it', () => {
  const said = [
    [agent('critic'), 'approve'],
    [person('robin'), 'approve'],
  ];
  const ok = saying(['critic', PERSON], said);
  assert.deepEqual([reviewState(ok), waitsOn(ok)], ['accepted', null]);
  assert.equal(reviewState(saying(['critic', PERSON], [...said, [agent('critic'), 'comment', ['c-1']]])), 'accepted');
  assert.equal(reviewState(saying(['critic', PERSON], [...said, [agent('critic'), 'request_changes', ['c-1']]])), 'rejected');
});

test('3a.35 closed, it waits on no one, and still says how it ended', () => {
  const closed = { closed: { by: 'person', at: 1 } };
  const no = saying(['critic'], [[agent('critic'), 'request_changes', ['c-1']]], closed);
  assert.deepEqual([standOf(no).state, standOf(no).closed, waitsOn(no), waitsOnPerson(no)], ['rejected', true, null, false]);
});

test('3a.17 a second comment doesn’t hide the first: its author still answers both', () => {
  const it = saying(
    ['critic'],
    [
      [agent('critic'), 'request_changes', ['c-1']],
      [agent('critic'), 'comment', ['c-2']],
    ],
  );
  assert.deepEqual([awaitsOf(it, 'critic'), turnOf(it, 'critic')], [['c-1', 'c-2'], 'author']);
});

test('3a.36 to 3a.36d several people: one approval answers for all, but a request for changes is its own person’s to clear', () => {
  const people = (/** @type {any[][]} */ ...said) => saying([PERSON], said);
  const [robin, sam] = [person('robin'), person('sam')];
  assert.equal(reviewState(people([sam, 'approve'])), 'accepted');
  const split = people([robin, 'request_changes', ['you-1-1']], [sam, 'approve']);
  assert.deepEqual([reviewState(split), waitsOn(split)], ['rejected', 'author']);
  assert.deepEqual([standing(split, PERSON, 'robin'), standing(split, PERSON, 'sam'), standing(split, PERSON, 'kim')], ['request_changes', 'approve', null]);
  assert.equal(reviewState(people([robin, 'request_changes', ['you-1-1']], [sam, 'approve'], [robin, 'approve'])), 'accepted');
  const both = people([robin, 'request_changes', ['you-1-1']], [sam, 'request_changes', ['you-1-2']], [robin, 'approve']);
  assert.equal(reviewState(both), 'rejected');
});

test('a request for changes from before people were named is of whoever speaks next, so it never stands with nobody to clear it', () => {
  const old = { person: true };
  const it = saying([PERSON], [[old, 'request_changes', ['you-1-1']]]);
  assert.equal(standing(it, PERSON, 'robin'), 'request_changes', 'the sender’s own, while it names nobody');
  const robins = saying(
    [PERSON],
    [
      [old, 'request_changes', ['you-1-1']],
      [person('robin'), 'comment', ['you-1-2']],
    ],
  );
  assert.deepEqual([...othersThreads(robins, 'sam')].sort(), ['you-1-1', 'you-1-2'], 'and its comments are theirs too, for another’s approval to leave');
  assert.deepEqual([...othersThreads(robins, 'robin')], []);
  assert.equal(
    reviewState(
      saying(
        [PERSON],
        [
          [old, 'request_changes', ['you-1-1']],
          [person('robin'), 'approve'],
          [person('sam'), 'comment', ['you-1-2']],
        ],
      ),
    ),
    'accepted',
  );
});

test('the person is required once they asked for changes, on whatever revision it was', () => {
  const it = saying(
    ['critic'],
    [
      [person('robin'), 'request_changes', ['you-1-1'], 1],
      [agent('critic'), 'approve', [], 2],
    ],
    { revision: 2 },
  );
  assert.deepEqual([requiredOf(it).map((r) => r.who), waitsOn(it)], [['critic', PERSON], 'person']);
});

test('two early reviewers, kept by handle alone, are two', () => {
  const item = {
    block: { id: 'plan', type: 'review' },
    reviews: ['critic', 'perf'].map((handle) => ({ handle, verdict: 'approve', revision: 1, threads: [] })),
  };
  assert.deepEqual(
    reviewersOf(item)
      .filter((r) => !r.required)
      .map((r) => r.handle),
    ['critic', 'perf'],
  );
});
