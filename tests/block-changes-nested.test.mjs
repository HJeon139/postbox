// A temporary agent started by a reviewer of the review never acts as its author (#2417; designs/architecture/
// child-sessions.md, “Its parent’s reviews”): the rule covers every agent from the one that updates up to the author,
// so a reviewer can’t revise a review through a helper it started and then approve it, nor be named to approve it after.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { reviewState } from '../shared/review-states.mjs';
import * as arrange from './arrange.mjs';
import { BASE, room, TEXT, WHY } from './review-required-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const REVISED = `${TEXT}\nMore.`;
const THROUGH =
  'Nothing was changed: @perf, which you work for, reviews plan, so you can’t update it as @author, its author. Say in your result what you’d change.';

/**
 * A room with @author’s review, whose list names these, and @extra started by @perf, started by @author: a helper of a
 * helper. @param {string[] | undefined} required @param {any} [store]
 */
async function nested(required, store) {
  const s = room({ required, store, handles: ['author', 'critic', 'perf', 'extra'] });
  await s.settle();
  const starts = (/** @type {string} */ child, /** @type {string} */ by) =>
    s.store.emit('persona', { ...s.store.pending.persona(s.who(child)), child: { by: s.se(by).id, parent: s.who(by) } });
  starts('perf', 'author');
  starts('extra', 'perf');
  const update = (/** @type {string} */ handle, /** @type {any} */ change = {}) =>
    s.tools(handle).update_block({ block: { ...BASE, content: REVISED, ...change } });
  const word = (/** @type {string} */ handle, /** @type {string} */ verdict = 'approve', /** @type {any[]} */ comments = []) =>
    s.tools(handle).review_block({ blockId: 'plan', revision: s.item().revision ?? 1, verdict, comments });
  return { ...s, update, word };
}

/** Who acted as the review’s author, by handle. @param {any} s */
const actedBy = (s) => (s.item().actedBy ?? []).map((/** @type {string} */ p) => ['perf', 'extra'].find((h) => s.who(h) === p));

test('a helper of a reviewer the review names can’t revise it as its author', async () => {
  const s = await nested(['perf']);
  const r = await s.update('extra');
  assert.equal(r.ok, false);
  assert.equal(r.message, THROUGH);
  assert.equal(s.item().block.content, TEXT);
  assert.equal(s.item().actedBy, undefined);
  await s.done();
});

test('a helper of a reviewer that gave its word on the review can’t revise it as its author', async () => {
  const s = await nested(undefined);
  const said = await s.word('perf', 'comment', WHY);
  assert.equal(said.ok, true, said.message);
  await s.settle();
  const r = await s.update('extra');
  assert.equal(r.ok, false);
  assert.equal(r.message, THROUGH);
  assert.equal(s.item().block.content, TEXT);
  await s.done();
});

test('a helper of an agent its author names to approve the review while the helper’s update waits is refused', async () => {
  const s = await nested(undefined);
  const update = s.update('extra');
  arrange.setItem(s.rt, s.t.id, s.item().id, { required: [{ who: s.who('perf'), handle: 'perf' }] });
  const r = await update;
  assert.equal(r.ok, false);
  assert.equal(r.message, THROUGH);
  assert.equal(s.item().block.content, TEXT);
  await s.done();
});

test('every agent between a helper and the author acted as the author, so none can approve the review or be named to', async () => {
  const s = await nested(undefined);
  const r = await s.update('extra');
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(actedBy(s), ['extra', 'perf']);
  const named = await s.update('author', { required: ['perf'] });
  assert.equal(named.ok, false);
  assert.match(named.message, /^required names perf, which updated plan as its author, and an author doesn’t approve its own review\./);
  const approve = await s.word('perf');
  assert.equal(approve.ok, false);
  assert.equal(approve.message, 'You updated plan as @author, its author, so you can’t also review it. Say in your result what you’d change.');
  assert.notEqual(reviewState(s.item()), 'accepted');
  await s.done();
});

test('a helper of a helper that reviews nothing on the review still revises it as its author', async () => {
  const s = await nested(undefined);
  const r = await s.update('extra');
  assert.equal(r.ok, true, r.message);
  assert.equal(s.item().block.content, REVISED);
  await s.done();
});

test('a reviewer outside the chain still approves a revision a helper of a helper made', async () => {
  const s = await nested(['critic']);
  const r = await s.update('extra');
  assert.equal(r.ok, true, r.message);
  const approve = await s.word('critic');
  assert.equal(approve.ok, true, approve.message);
  assert.equal(reviewState(s.item()), 'accepted');
  await s.done();
});

test('every agent of the chain that acted as the author is still recorded after a restart', async () => {
  const dir = tempDir('pb-nested-acted-');
  const store = await new Store(dir).load();
  const s = await nested(undefined, store);
  const r = await s.update('extra');
  assert.equal(r.ok, true, r.message);
  await s.done();
  await store.flush();
  await store.close();
  const kept = await new Store(dir).load();
  const it = [...kept.pending.items(s.t.id)].find((x) => x.kind === 'block' && x.block.id === 'plan');
  assert.deepEqual(it.actedBy, [s.who('extra'), s.who('perf')]);
  await kept.close();
});
