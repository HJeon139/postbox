// #2214's integrator review: an author's in-place reply, resolve or title change to a review is a write that can be held
// behind a commit, and no longer raises the revision, so nothing refuses what comes next as stale. What comes next
// builds on the review as written, held writes included (store.pending), as a correction does (review-correct.mjs):
// the person's answer, and another agent's review_block. Each keeps what the author wrote.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { reviewIn } from './review-item.mjs';
import { heldStore, setup, until } from './stop-reply-fixture.mjs';

const block = {
  id: 'plan',
  type: 'review',
  version: 1,
  title: 'plan.md',
  fallback: 'The plan',
  format: 'markdown',
  content: '# Plan\n\nWe index first.',
  threads: [{ id: 'own-1', status: 'open', line: 3, comments: [{ author: '@researcher', text: 'Check this.' }] }],
};

/**
 * The author's reply and new title, written while a commit is held, then `then` with the commit still held; the review
 * as it ends, once the commit is released. The person’s answer `then` gives is answered only after that, once the
 * commit’s line and its own are synced (#2602). @param {(f: any, itemId: string) => Promise<{ sent?: Promise<any> } | void>} then
 */
async function afterHeldReply(then) {
  const h = await heldStore();
  const f = await setup(async () => {}, h.store);
  const critic = f.rt.createPersona({ handle: 'critic', backend: 'claude-code' });
  // A conversation of the author's and @critic's own.
  const t = f.rt.createThread({ projectId: 'p1', title: 'Review', personaIds: [arrange.persona(f.rt, 'researcher').id, critic.id] });
  Object.assign(f, { t, se: arrange.agentIn(f.rt, t.id, 'researcher') });
  const author = f.rt.toolsFor(f.se.id);
  assert.equal(author.show_block({ block }).ok, true);
  const item = () => reviewIn(f.rt, f.t.id, 'plan', f.rt.store.pending.items(f.t.id));
  await h.store.flush();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  const replied = block.threads.map((t) => ({ ...t, comments: [...t.comments, { author: '@researcher', text: 'Done it.' }] }));
  const r = await author.update_block({ block: { ...block, title: 'plan-v2.md', threads: replied } });
  assert.equal(r.ok, true, r.message);
  const answer = await then(f, item().id);
  h.release();
  await commit;
  await answer?.sent;
  await h.store.flush();
  const end = reviewIn(f.rt, f.t.id, 'plan');
  await h.store.close();
  return end;
}

/** Waits until the person’s answer is held behind the commit, as store.pending has it. @param {any} f */
const heldAnswer = (f) => until(() => f.rt.store.pending.items(f.t.id).some((/** @type {any} */ i) => i.kind === 'voice'), 'the answer held behind the commit');

test('#2214 the person’s answer behind a held commit keeps the author’s in-place reply and new title', async () => {
  const end = await afterHeldReply(async (f, id) => {
    const sent = f.rt.act(f.t.id, id, 'submit', { verdict: 'request_changes', comments: [{ line: 1, text: 'Cut this.' }] }, 1);
    await heldAnswer(f);
    const said = f.rt.store.pending.items(f.t.id).findLast((/** @type {any} */ i) => i.kind === 'voice');
    assert.equal(said.answerTo.title, 'plan-v2.md', 'the answer’s line names the block as written');
    return { sent };
  });
  assert.equal(end.block.title, 'plan-v2.md', 'the new title stays');
  assert.deepEqual(
    end.block.threads.map((/** @type {any} */ t) => [t.id, t.comments.map((/** @type {any} */ c) => c.text)]),
    [
      ['own-1', ['Check this.', 'Done it.']],
      ['you-1-1', ['Cut this.']],
    ],
    'the reply stays, and the person’s comment is added',
  );
  assert.equal(end.answered, true);
});

test('#2217 a verdict sent again while the first is held behind a commit changes nothing, and is refused', async () => {
  const end = await afterHeldReply(async (f, id) => {
    const approve = () => f.rt.act(f.t.id, id, 'submit', { verdict: 'approve', comments: [] }, 1);
    const sent = approve();
    await heldAnswer(f);
    assert.equal(f.rt.store.item(f.t.id, id).answered ?? false, false, 'the first isn’t published yet');
    await assert.rejects(approve, /Nothing new to send/);
    return { sent };
  });
  assert.deepEqual(
    end.reviews.map((/** @type {any} */ r) => r.verdict),
    ['approve'],
  );
});

test('#2214 another agent’s review_block behind a held commit keeps the author’s in-place reply', async () => {
  const end = await afterHeldReply(async (f) => {
    const critic = arrange.agentIn(f.rt, f.t.id, 'critic');
    const r = await f.rt.toolsFor(critic.id).review_block({ blockId: 'plan', comments: [{ line: 1, text: 'Say why.' }] });
    assert.equal(r.ok, true, r.message);
  });
  assert.equal(end.block.title, 'plan-v2.md');
  assert.deepEqual(
    end.block.threads.map((/** @type {any} */ t) => [t.id, t.comments.map((/** @type {any} */ c) => c.text)]),
    [
      ['own-1', ['Check this.', 'Done it.']],
      ['critic-2', ['Say why.']],
    ],
  );
});

test('#2221 an app review answered on the version its page showed is refused, though the newer one is held', async () => {
  const h = await heldStore();
  const f = await setup(async () => {}, h.store);
  const tools = f.rt.toolsFor(f.se.id);
  const app = { id: 'rv-app', type: 'review', version: 1, title: 'The app', fallback: 'Review the app.', format: 'app', appId: 'one' };
  assert.equal(tools.show_app({ id: 'one', title: 'One', code: '<p>v1</p>', permissions: [] }).ok, true);
  assert.equal(tools.show_block({ block: app }).ok, true);
  const it = () => reviewIn(f.rt, f.t.id, 'rv-app', f.rt.store.pending.items(f.t.id));
  await h.store.flush();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  // v2 lands behind the held commit; the person approves the v1 their page still shows.
  assert.equal(tools.update_app({ id: 'one', code: '<p>v2</p>' }).ok, true);
  const approve = () => f.rt.act(f.t.id, it().id, 'submit', { verdict: 'approve', comments: [], shownVersion: 1 }, 1);
  await assert.rejects(approve, /This changed while you were answering/);
  h.release();
  await commit;
  await h.store.flush();
  assert.equal(it().revision, 2, 'the approval was of v1, so v2 asks again');
  assert.equal(it().answered, false);
  await h.store.close();
});

test('#2215 the person’s reply behind a held commit, in the thread the author just replied in, keeps both', async () => {
  const end = await afterHeldReply(async (f, id) => {
    const sent = f.rt.act(f.t.id, id, 'submit', { verdict: 'comment', comments: [{ threadId: 'own-1', text: 'Fine.' }] }, 1);
    await heldAnswer(f);
    return { sent };
  });
  assert.deepEqual(
    end.block.threads.map((/** @type {any} */ t) => [t.id, t.comments.map((/** @type {any} */ c) => c.text)]),
    [['own-1', ['Check this.', 'Done it.', 'Fine.']]],
  );
});
