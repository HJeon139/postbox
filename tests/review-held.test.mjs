// #2214's integrator review: an author's in-place reply, resolve or title change to a review is a write that can be held
// behind a commit, and no longer raises the revision, so nothing refuses what comes next as stale. What comes next
// builds on the review as written, held writes included (store.pending), as a correction does (review-correct.mjs):
// the person's answer, and another agent's review_block. Each keeps what the author wrote.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { heldStore, setup } from './stop-reply-fixture.mjs';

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
 * as it ends, once the commit is released. @param {(f: any, itemId: string) => any} then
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
  const item = () => f.rt.store.pending.items(f.t.id).find((/** @type {any} */ i) => i.block?.id === 'plan');
  await h.store.flush();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  const replied = block.threads.map((t) => ({ ...t, comments: [...t.comments, { author: '@researcher', text: 'Done it.' }] }));
  const r = author.update_block({ block: { ...block, title: 'plan-v2.md', threads: replied } });
  assert.equal(r.ok, true, r.message);
  await then(f, item().id);
  h.release();
  await commit;
  await h.store.flush();
  const end = f.rt.store.items(f.t.id).find((/** @type {any} */ i) => i.block?.id === 'plan');
  await h.store.close();
  return end;
}

test('#2214 the person’s answer behind a held commit keeps the author’s in-place reply and new title', async () => {
  const end = await afterHeldReply((f, id) => f.rt.act(f.t.id, id, 'submit', { verdict: 'request_changes', comments: [{ line: 1, text: 'Cut this.' }] }, 1));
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

test('#2214 another agent’s review_block behind a held commit keeps the author’s in-place reply', async () => {
  const end = await afterHeldReply((f) => {
    const critic = arrange.agentIn(f.rt, f.t.id, 'critic');
    const r = f.rt.toolsFor(critic.id).review_block({ blockId: 'plan', comments: [{ line: 1, text: 'Say why.' }] });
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
