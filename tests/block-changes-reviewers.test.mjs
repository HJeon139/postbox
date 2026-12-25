// A temporary agent that reviews its parent’s review never acts as the review’s author (#2417; designs/architecture/
// child-sessions.md, “Its parent’s reviews”): an author doesn’t approve its own review, so a reviewer doesn’t write
// the text it approves, nor settle what it asked of the author.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { adopted, withChild } from './child-review-fixture.mjs';
import { base } from './review-rereview-fixture.mjs';
import { LINES, on, room } from './review-updates-fixture.mjs';

const REVISED = [...LINES.slice(0, 9), 'Line 10, revised.'].join('\n');
const REFUSED =
  'Nothing was changed: you review plan, so you can’t also update it as @author, its author. Give your word on it with review_block, and say in your result what you’d change.';
/** An update that settles @critic’s thread. */
const SETTLE = { id: 'plan', threads: [{ id: 'c1', status: 'resolved', comments: [{ text: 'Done.' }] }] };

/**
 * A room with @critic’s thread on @author’s review, whose list names these, and @perf then started by @author, once
 * the turns their asks start are over: a temporary agent with no task leaves when a turn ends. @param {string[]} required
 */
async function naming(required) {
  const s = room([on('c1')]);
  await s.send({ required });
  await s.settle();
  return adopted(s);
}

test('a temporary agent named to approve its parent’s review can’t revise it or settle its threads as its parent', async () => {
  const s = await naming(['perf']);
  for (const block of [{ ...base, content: REVISED }, SETTLE]) {
    const r = await s.as(s.perf, block);
    assert.equal(r.ok, false, JSON.stringify(block));
    assert.equal(r.message, REFUSED);
  }
  assert.equal(s.item().block.content, LINES.join('\n'), 'the text it was asked to approve is its parent’s');
  assert.equal(s.item().revision, 2);
  assert.deepEqual(s.words('c1'), ['@critic Why?']);
});

test('a temporary agent that gave its word on its parent’s review can’t then update it as its parent', async () => {
  const s = withChild([on('c1')]);
  const said = await s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', revision: 2, comments: [{ line: 4, text: 'Why line 4?' }] });
  assert.equal(said.ok, true, said.message);
  const r = await s.as(s.perf, { ...base, content: REVISED });
  assert.equal(r.ok, false);
  assert.equal(r.message, REFUSED);
  assert.equal(s.item().revision, 2);
});

test('a temporary agent named to approve its parent’s review while its update waits to be stored is refused', async () => {
  const s = withChild([on('c1')]);
  const update = s.as(s.perf, { ...base, content: REVISED });
  // It comes to be named as the update waits: the list it was checked against as it was sent no longer holds.
  arrange.setItem(s.rt, s.t.id, s.item().id, { required: [{ who: s.perf.personaId, handle: 'perf' }] });
  const r = await update;
  assert.equal(r.ok, false);
  assert.equal(r.message, REFUSED);
  assert.equal(s.item().block.content, LINES.join('\n'));
});

test('a temporary agent its parent’s review doesn’t name still updates it as its parent', async () => {
  const s = await naming(['critic']);
  const settled = await s.as(s.perf, SETTLE);
  assert.equal(settled.ok, true, settled.message);
  const r = await s.as(s.perf, { ...base, content: REVISED });
  assert.equal(r.ok, true, r.message);
  assert.equal(s.item().block.content, REVISED);
  assert.deepEqual(s.words('c1'), ['@critic Why?', '@author Done.']);
});

test('a temporary agent that updated its parent’s review as its parent can’t then give its word on it', async () => {
  const s = await naming(['critic']);
  const r = await s.as(s.perf, { ...base, content: REVISED });
  assert.equal(r.ok, true, r.message);
  const approve = await s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', revision: 3, verdict: 'approve' });
  assert.equal(approve.ok, false);
  assert.equal(approve.message, 'You updated plan as @author, its author, so you can’t also review it. Say in your result what you’d change.');
  assert.equal(
    (s.item().reviews ?? []).some((/** @type {any} */ e) => e.handle === 'perf'),
    false,
  );
});

test('a review’s author can’t name a temporary agent that updated the review as its author to approve it', async () => {
  const s = withChild([on('c1')]);
  const r = await s.as(s.perf, SETTLE);
  assert.equal(r.ok, true, r.message);
  const named = await s.call({ ...base, content: s.item().block.content, required: ['perf'] });
  assert.equal(named.ok, false);
  assert.match(named.message, /^required names perf, which updated plan as its author, and an author doesn’t approve its own review\./);
  assert.equal(
    (s.item().required ?? []).some((/** @type {any} */ x) => x.who === s.perf.personaId),
    false,
  );
});
