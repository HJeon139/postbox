// New code of an app under review, whose review’s comments are in its journal (#2221, #2217): the review’s next revision is
// in the same write as the app’s version, writes nothing in the journal, and moves no comment.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appRoom, code } from './review-app-fixture.mjs';

/** The room, with a comment of @critic’s on a part of the app that’s open, and one it resolved. */
async function commented() {
  const s = await appRoom();
  await s.end('author');
  const comments = ['title', 'foot'].map((anchor) => ({ anchor, text: `Why this ${anchor}?` }));
  s.ok(await s.review('critic', 'request_changes', comments));
  s.ok(await s.tools('critic').review_block({ blockId: 'plan', revision: s.rev(), resolve: ['critic-2'] }));
  await s.settle();
  return s;
}
const raw = (/** @type {any} */ s) => s.store.pending.item(s.t.id, s.item().id);

test('the app’s version and its review’s revision are one write, with nothing in the journal, and the finished comment leaves the draft', async () => {
  const s = await commented();
  const { size } = raw(s).review;
  /** Which run of code each event came in. @type {[string, number][]} */
  const events = [];
  let run = 0;
  s.store.subscribe((/** @type {any} */ e) => {
    events.push([e.type, run]);
    setImmediate(() => run++);
  });
  await s.app({ code: code('v2') });
  const runs = new Set(events.filter(([type]) => type === 'app' || type.startsWith('item.')).map(([, at]) => at));
  assert.equal(runs.size, 1);
  const { review, block, past } = raw(s);
  assert.deepEqual([s.rev(), review.size, block.threads, past[0].threads], [2, size, undefined, undefined]);
  assert.deepEqual([review.counts.draft, review.first.map((/** @type {any} */ t) => t.id), review.finished], [1, ['critic-1'], { 1: [1, 0] }]);
  await s.done();
});

test('a comment resolved on one version of the app is on its part again, opened after three more', async () => {
  const s = await commented();
  for (const v of ['v2', 'v3', 'v4']) await s.app({ code: code(v) });
  const it = s.item();
  await s.rt.act(s.t.id, it.id, '@status', { threadId: 'critic-2', status: 'open' });
  const thread = s.item().block.threads.find((/** @type {any} */ t) => t.id === 'critic-2');
  assert.deepEqual([s.rev(), thread.status, thread.anchor, thread.outdated], [4, 'open', 'foot', undefined]);
  await s.done();
});

test('a comment that lands as its app changes is on the review, whichever comes first', async () => {
  const s = await commented();
  const [said] = await Promise.all([
    s.you('comment', [{ anchor: 'title', text: 'Mine too.' }]).then(
      () => 'taken',
      (/** @type {any} */ e) => e.status,
    ),
    s.app({ code: code('v2') }),
  ]);
  const { threads } = s.item().block;
  assert.equal(s.rev(), 2);
  // Taken on the revision it was sent on, or refused as that one was replaced, and never lost without a word.
  assert.equal(threads.length, said === 'taken' ? 3 : 2);
  assert.ok(said === 'taken' || said === 409, String(said));
  await s.done();
});

/** Does something once, as update_app has read the reviews it revises, and before it writes. @param {any} s @param {() => any} act */
function onceRead(s, act) {
  const { reviews } = s.rt.apps;
  const read = reviews.read.bind(reviews);
  reviews.read = async (/** @type {any[]} */ ...of) => {
    reviews.read = read;
    const got = await read(...of);
    await act();
    return got;
  };
}

test('a comment stored after its app’s new code read the review, and before that’s written, is there after both', async () => {
  const s = await commented();
  onceRead(s, async () => s.ok(await s.tools('critic').review_block({ blockId: 'plan', revision: 1, comments: [{ anchor: 'title', text: 'Just now.' }] })));
  await s.app({ code: code('v2') });
  const said = s.item().block.threads.flatMap((/** @type {any} */ t) => t.comments.map((/** @type {any} */ c) => c.text));
  assert.deepEqual([s.rev(), said, raw(s).review.counts.open], [2, ['Why this title?', 'Why this foot?', 'Just now.'], 2]);
  s.ok(await s.tools('critic').review_block({ blockId: 'plan', revision: 2, comments: [{ anchor: 'title', text: 'And after.' }] }));
  assert.equal(raw(s).review.counts.comments, 4, 'the next is written after it, not over it');
  await s.done();
});

test('a Stop while update_app reads its reviews: the app and its review are as they were', async () => {
  const s = await commented();
  s.rt.sendMessage(s.t.id, { text: '@author go on' });
  await s.settle();
  const tools = s.tools('author');
  onceRead(s, () => s.rt.stop(s.se('author').id, { by: 'you' }));
  const r = await tools.update_app({ id: 'one', code: code('v2') });
  assert.deepEqual([r.ok, r.message], [false, 'Nothing was changed: the person stopped this turn.']);
  assert.deepEqual([s.store.pending.app('one').current, s.rev()], [1, 1]);
  await s.done();
});

test('the draft’s count has the comments that finished on this revision, until the next', async () => {
  const s = await commented();
  const { counts, first } = raw(s).review;
  assert.deepEqual([counts.open, counts.resolved, counts.draft, first.length], [1, 1, 2, 2]);
  await s.done();
});

test('the newest comments are still the first page after the app’s new code, though the ones that were had finished', async () => {
  const s = await appRoom();
  await s.end('author');
  const say = async (/** @type {any} */ args) => s.ok(await s.tools('critic').review_block({ blockId: 'plan', revision: s.rev(), ...args }));
  await say({ comments: Array.from({ length: 45 }, (_v, i) => ({ anchor: 'title', text: `Point ${i}.` })) });
  await say({ resolve: Array.from({ length: 20 }, (_v, i) => `critic-${i + 26}`) });
  await s.app({ code: code('v2') });
  const { counts, first } = raw(s).review;
  assert.deepEqual([counts.draft, first.length, first.at(-1).id, first[0].said[0][1].text], [25, 20, 'critic-25', 'Point 5.']);
  await s.done();
});

test('an app whose review’s comments can’t be read is still changed, and its review revised', async () => {
  const s = await commented();
  s.rt.apps.reviews.read = () => Promise.reject(new Error('Postbox couldn’t read this review’s comments (EACCES).'));
  const r = await s.app({ code: code('v2') });
  assert.match(r.message, /Its review plan is at revision 2 now/);
  assert.equal(raw(s).revision, 2);
  await s.done();
});
