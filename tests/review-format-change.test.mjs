// A review that changes format, between an app and a text (#2217, row 6.24 of designs/review-cases.md): every comment
// loses its place, whatever it was on, and the review takes comments after each step.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base, setup } from './review-rereview-fixture.mjs';

const REGION = { x: 10, y: 20, w: 30, h: 40, width: 375, height: 600, version: 1 };
const TEXT = 'One.\nTwo.\nThree.';

/** A review of an app with a comment on a region, one on a part, and one resolved. */
async function appReview() {
  const s = setup();
  const tools = s.rt.toolsFor(s.author.id);
  assert.equal(tools.show_app({ id: 'app-1', title: 'One', code: '<p>1</p>', permissions: [] }).ok, true);
  const { content: _c, ...rest } = /** @type {any} */ (base);
  const app = { ...rest, id: 'look', format: 'app', appId: 'app-1' };
  const text = { ...base, id: 'look', content: TEXT };
  assert.equal(tools.show_block({ block: app }).ok, true);
  const item = () => s.rt.store.items(s.t.id).find((/** @type {any} */ i) => i.kind === 'block' && i.block.id === 'look');
  const critic = (/** @type {any} */ args) => {
    const r = s.rt.toolsFor(s.critic.id).review_block({ blockId: 'look', revision: item().revision ?? 1, ...args });
    assert.equal(r.ok, true, r.message);
  };
  const update = (/** @type {any} */ block) => {
    const r = tools.update_block({ block });
    assert.equal(r.ok, true, r.message);
  };
  const person = (/** @type {any[]} */ comments) => s.rt.act(s.t.id, item().id, 'submit', { verdict: 'comment', comments }, item().revision ?? 1);
  critic({
    comments: [
      { anchor: 'region 1', region: REGION, text: 'Too dark.' },
      { anchor: 'title', text: 'Bigger.' },
      { anchor: 'foot', text: 'Cut it.' },
    ],
  });
  await s.settle();
  critic({ resolve: [item().block.threads[2].id] });
  await s.settle();
  return { ...s, app, text, item, critic, update, person };
}

test('6.24 an app review with a marked region becomes a text and back, and takes everyone’s comments after each', async () => {
  const s = await appReview();
  const statuses = () => s.item().block.threads.map((/** @type {any} */ t) => t.status);
  s.update(s.text);
  assert.deepEqual(statuses(), ['outdated', 'outdated', 'resolved']);
  assert.ok(s.item().block.threads.every((/** @type {any} */ t) => t.outdated?.revision === 1));
  // Opened again, it’s on a region still, in a review of a text.
  s.critic({
    comments: [
      { threadId: s.item().block.threads[0].id, text: 'Still too dark.' },
      { line: 2, text: 'Why two?' },
    ],
  });
  s.person([{ line: 3, text: 'And three?' }]);
  await s.settle();
  assert.deepEqual(statuses(), ['open', 'outdated', 'resolved', 'open', 'open']);
  s.update(s.app);
  assert.deepEqual(statuses(), ['open', 'outdated', 'resolved', 'outdated', 'outdated'], 'its lines went, as its parts did');
  s.critic({ comments: [{ anchor: 'title', text: 'Better.' }] });
  s.person([{ anchor: 'title', text: 'Agreed.' }]);
  await s.settle();
  assert.equal(s.item().block.threads.length, 7);
});

test('6.24 a comment with both a part and a line goes outdated by the format, not by which of them it has', async () => {
  const s = await appReview();
  s.update({ ...s.app, threads: [{ id: 'n', anchor: 'title', comments: [{ text: 'Right?' }] }] });
  const { threads } = s.item().block;
  s.rt.threads.patchItem(s.t.id, s.item().id, { block: { ...s.item().block, threads: threads.map((/** @type {any} */ t) => ({ ...t, line: 1 })) } });
  s.update(s.text);
  assert.ok(s.item().block.threads.every((/** @type {any} */ t) => t.outdated));
  await s.settle();
});

test('a region is only on an app’s review, or on a comment left from one', async () => {
  const { validateBlock } = await import('../shared/catalog.mjs');
  const thread = { id: 'a', status: 'open', anchor: 'region 1', region: REGION, comments: [{ author: '@critic', text: 'x' }] };
  const review = (/** @type {any} */ t) => validateBlock({ ...base, content: TEXT, threads: [t] }).ok;
  assert.equal(review(thread), false);
  for (const status of ['open', 'addressed', 'resolved', 'outdated'])
    assert.equal(review({ ...thread, status, outdated: { revision: 1, excerpt: 'region 1' } }), true, status);
});
