// Which block an agent’s update names (server/block-changes.mjs): a temporary agent acts on the review of the agent that
// started it, as that agent could, so review work handed to it doesn’t come back to its parent to apply (#2417;
// designs/architecture/child-sessions.md, “Its parent’s reviews”). Any other agent’s blocks stay their own.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextNeed } from '../server/card-needs.mjs';
import { reviewState, waitsOn } from '../shared/review-states.mjs';
import { base } from './review-rereview-fixture.mjs';
import { LINES, on, room } from './review-updates-fixture.mjs';

/** The room, with @perf started by @author as a temporary agent. @param {any[]} threads */
function withChild(threads) {
  const s = room(threads);
  const { store } = s.rt;
  store.emit('persona', { ...store.pending.persona(s.perf.personaId), child: { by: s.author.id, parent: s.author.personaId } });
  const as = (/** @type {any} */ se, /** @type {any} */ block) => s.rt.toolsFor(se.id).update_block({ block });
  return { ...s, as };
}

test('a temporary agent settles a thread on the review of the agent that started it, as that agent would', async () => {
  const done = { id: 'plan', threads: [{ id: 'c1', status: 'resolved', comments: [{ text: 'Done: the index comes first.' }] }] };
  const s = withChild([on('c1')]);
  const r = await s.as(s.perf, done);
  assert.equal(r.ok, true, r.message);
  const itself = withChild([on('c1')]);
  assert.equal((await itself.as(itself.author, done)).ok, true);
  assert.deepEqual(s.thread('c1'), itself.thread('c1'), 'the same as its parent’s own update');
  assert.equal(s.thread('c1').status, 'addressed', 'a reviewer’s thread waits for the reviewer to settle');
  assert.deepEqual(s.words('c1'), ['@critic Why?', '@author Done: the index comes first.'], 'it answers as the review’s author');
});

test('a temporary agent posts a revision of the review of the agent that started it', async () => {
  const s = withChild([on('c1')]);
  const content = [...LINES.slice(0, 9), 'Line 10, revised.'].join('\n');
  const r = await s.as(s.perf, { ...base, content });
  assert.equal(r.ok, true, r.message);
  assert.equal(s.item().revision, 3);
  assert.equal(s.item().block.content, content);
  assert.equal(s.item().sessionId, s.author.id, 'the review stays its author’s');
});

test('an agent that wasn’t started by the review’s author can’t update it', async () => {
  const s = withChild([on('c1')]);
  const r = await s.as(s.critic, { id: 'plan', threads: [{ id: 'c1', status: 'resolved', comments: [{ text: 'Mine now.' }] }] });
  assert.equal(r.ok, false);
  assert.match(r.message, /There’s no block with id plan to update/);
  assert.equal(s.thread('c1').status, 'open');
  assert.deepEqual(s.words('c1'), ['@critic Why?']);
});

test('a temporary agent can’t update a block of its parent’s that isn’t a review', async () => {
  const s = withChild([]);
  const pick = { id: 'pick', type: 'choice', version: 1, fallback: 'Pick one', options: [{ id: 'a', label: 'A' }] };
  assert.equal(s.rt.toolsFor(s.author.id).show_block({ block: pick }).ok, true);
  const r = await s.as(s.perf, { ...pick, options: [{ id: 'b', label: 'B' }] });
  assert.equal(r.ok, false);
  assert.match(r.message, /There’s no block with id pick to update/);
  const shown = [...s.rt.store.pending.items(s.t.id)].find((/** @type {any} */ x) => x.block?.id === 'pick');
  assert.deepEqual(
    shown.block.options.map((/** @type {any} */ o) => o.id),
    ['a'],
  );
});

test('a temporary agent can’t name who must approve its parent’s review, so it can’t hand the review to itself', async () => {
  const s = withChild([]);
  const r = await s.as(s.perf, { ...base, content: s.item().block.content, required: ['perf'] });
  assert.equal(r.ok, false);
  assert.match(r.message, /Only @author, which showed plan, decides who must approve it/);
  assert.equal(s.item().required, undefined, 'it still waits on the person');
  // Of the revision it reads, so the approval lands rather than being refused as stale.
  const approved = await s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', revision: 2, verdict: 'approve' });
  assert.equal(approved.ok, true, approved.message);
  assert.equal(reviewState(s.item()), 'review', 'its approval doesn’t accept the review');
  assert.equal(waitsOn(s.item()), 'person', 'the person still has the final say');
});

test('a temporary agent’s revision of a review that waits on the person needs the person, as its parent’s would', async () => {
  const s = withChild([]);
  assert.equal(waitsOn(s.item()), 'person');
  // Made in the child’s own turn, which isn’t its parent’s: the parent is idle.
  const turn = { id: 'tu_child', sessionId: s.perf.id, threadId: s.t.id };
  const content = [...LINES.slice(0, 9), 'Line 10, revised.'].join('\n');
  const r = await s.rt.toolsFor(s.perf.id, turn).update_block({ block: { ...base, content } });
  assert.equal(r.ok, true, r.message);
  assert.equal(s.item().revision, 3);
  assert.notEqual(s.item().turnId, turn.id, 'the child’s turn isn’t stamped on its parent’s review');
  assert.equal(waitsOn(s.item()), 'person');
  const need = s.rt.store.pending.session(s.author.id).needs;
  assert.deepEqual([need?.kind, need?.itemId], ['review', s.item().id], 'its parent needs the person for it');
  // Read again from what’s stored, as a restart or another card’s answer reads it.
  assert.deepEqual(nextNeed(s.rt, s.rt.store.pending.session(s.author.id)), need);
  assert.equal(s.rt.store.pending.session(s.perf.id).needs ?? null, null);
});

test('a temporary agent’s update is refused, not crashed, when its parent leaves while it waits to be stored', async () => {
  const s = withChild([on('c1')]);
  const content = [...LINES.slice(0, 9), 'Line 10, revised.'].join('\n');
  const update = s.as(s.perf, { ...base, content });
  s.rt.deleteSession(s.author.id);
  const r = await update;
  assert.equal(r.ok, false);
  assert.equal(r.message, 'Nothing was changed: the agent that showed this review left the conversation while your update waited, so it can’t be updated.');
  assert.equal(s.item().revision, 2);
});

test('a temporary agent in another conversation than the agent that started it can’t update that agent’s review', async () => {
  const s = withChild([on('c1')]);
  const { rt } = s;
  const elsewhere = rt.createThread({ projectId: 'p1', title: 'U', personaIds: [rt.createPersona({ handle: 'kid' }).id] });
  const kid = rt.sessions.in(elsewhere.id)[0];
  rt.store.emit('persona', { ...rt.store.pending.persona(kid.personaId), child: { by: s.author.id, parent: s.author.personaId } });
  const r = await s.as(kid, { id: 'plan', threads: [{ id: 'c1', status: 'resolved', comments: [{ text: 'From elsewhere.' }] }] });
  assert.equal(r.ok, false);
  assert.match(r.message, /There’s no block with id plan to update/);
  assert.deepEqual(s.words('c1'), ['@critic Why?']);
});

test('a grandchild updates the review of the agent that started its parent', async () => {
  const s = withChild([on('c1')]);
  const { store } = s.rt;
  // @critic, started by @perf, which @author started.
  store.emit('persona', { ...store.pending.persona(s.critic.personaId), child: { by: s.perf.id, parent: s.perf.personaId } });
  const content = [...LINES.slice(0, 9), 'Line 10, from the grandchild.'].join('\n');
  const r = await s.as(s.critic, { ...base, content });
  assert.equal(r.ok, true, r.message);
  assert.equal(s.item().block.content, content);
  assert.equal(s.item().sessionId, s.author.id);
});

test('a temporary agent’s update of its parent’s review asks the reviewer again as from its parent', async () => {
  const s = withChild([on('c1')]);
  const r = await s.as(s.perf, { id: 'plan', threads: [{ id: 'c1', status: 'resolved', comments: [{ text: 'Done.' }] }] });
  assert.equal(r.ok, true, r.message);
  await s.settle();
  assert.deepEqual(
    s.rereviews('critic').map((h) => h.message.event.from),
    ['author'],
  );
});

test('a temporary agent can’t withdraw its parent’s review or set its outcome', async () => {
  const s = withChild([on('c1')]);
  for (const block of [
    { id: 'plan', withdraw: 'Not needed.' },
    { id: 'plan', outcome: 'Merged.' },
  ]) {
    const r = await s.as(s.perf, block);
    assert.equal(r.ok, false, JSON.stringify(block));
    assert.match(r.message, /There’s no block with id plan to update/);
  }
  assert.equal(s.item().closed ?? null, null);
  assert.equal(s.item().block.outcome, undefined);
});

test('once its parent is gone, a temporary agent can’t update the review, nor through a new agent given the handle', async () => {
  const s = withChild([on('c1')]);
  const { rt } = s;
  rt.deletePersona(s.author.personaId);
  const again = rt.ensureSession(s.t.id, rt.createPersona({ handle: 'author' }).id);
  assert.equal(rt.store.pending.session(s.perf.id)?.handle, 'perf', 'the child is still here');
  rt.store.emit('persona', { ...rt.store.pending.persona(s.critic.personaId), child: { by: again.id, parent: again.personaId } });
  const done = { id: 'plan', threads: [{ id: 'c1', status: 'resolved', comments: [{ text: 'Mine now.' }] }] };
  for (const se of [s.perf, s.critic]) {
    const r = await s.as(se, done);
    assert.equal(r.ok, false, se.handle);
    assert.match(r.message, /There’s no block with id plan to update/);
  }
  assert.deepEqual(s.words('c1'), ['@critic Why?']);
});
