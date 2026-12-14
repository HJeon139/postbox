// #2067: reactions and review comment corrections behind a held commit read the item as written (store.pending.item)
// so a second click doesn’t overwrite the first.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toggleReaction } from '../server/reactions.mjs';
import { correctComment } from '../server/review-correct.mjs';
import { shareToConversation } from '../server/share-back.mjs';
import { reviewItem } from './review-item.mjs';
import { heldStore, setup } from './stop-reply-fixture.mjs';

async function withHeldCommit(seed, act) {
  const h = await heldStore();
  const f = await setup(async () => {}, h.store);
  const it = seed(f);
  await h.store.flush();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  try {
    await act(f, it);
  } finally {
    h.release();
    await commit;
    await h.store.flush();
  }
  return reviewItem(f.rt, f.t.id, f.rt.store.item(f.t.id, it.id));
}

test('#2067: toggling the same emoji twice behind a held commit ends in its original state', async () => {
  const after = await withHeldCommit(
    (f) => f.rt.threads.addItem(f.t.id, { kind: 'user', text: 'hello' }),
    (f, it) => {
      toggleReaction(f.rt.store, f.t.id, it.id, '👍');
      toggleReaction(f.rt.store, f.t.id, it.id, '👍');
    },
  );
  assert.deepEqual(after.reactions, []);
});

test('#2067: two different emoji toggled behind a held commit both stay', async () => {
  const after = await withHeldCommit(
    (f) => f.rt.threads.addItem(f.t.id, { kind: 'user', text: 'hello' }),
    (f, it) => {
      toggleReaction(f.rt.store, f.t.id, it.id, '👍');
      toggleReaction(f.rt.store, f.t.id, it.id, '✅');
    },
  );
  assert.deepEqual(
    after.reactions.map((r) => r.emoji),
    ['👍', '✅'],
  );
});

test('#2067: two review comment corrections behind a held commit both apply in order', async () => {
  const after = await withHeldCommit(
    (f) =>
      f.rt.threads.addItem(f.t.id, {
        kind: 'block',
        sessionId: f.se.id,
        personaId: f.se.personaId,
        handle: f.se.handle,
        valid: true,
        revision: 1,
        block: {
          id: 'rev-1',
          type: 'review',
          version: 1,
          format: 'markdown',
          content: 'line one\nline two',
          fallback: 'draft',
          threads: [{ id: 'th-1', status: 'open', line: 1, comments: [{ author: 'you', text: 'original' }] }],
        },
      }),
    async (f, it) => {
      await correctComment(f.rt, f.t.id, it.id, { threadId: 'th-1', text: 'first fix' });
      await correctComment(f.rt, f.t.id, it.id, { threadId: 'th-1', text: 'second fix' });
    },
  );
  assert.deepEqual(
    after.block.threads[0].comments.map((c) => c.text),
    ['original', 'first fix', 'second fix'],
  );
});

test('#2067: shareToConversation clicked twice behind a held commit shares the reply once and refuses the second', async () => {
  const h = await heldStore();
  const f = await setup(async () => {}, h.store);
  const topic = f.rt.createThread({ projectId: f.t.projectId, kind: 'topic', parentId: f.t.id, title: 'Topic' });
  const reply = f.rt.threads.addItem(topic.id, { kind: 'agent', sessionId: f.se.id, personaId: f.se.personaId, handle: f.se.handle, text: 'finding' });
  await h.store.flush();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  try {
    shareToConversation(f.rt, topic.id, reply.id);
    assert.throws(() => shareToConversation(f.rt, topic.id, reply.id), { status: 409 });
  } finally {
    h.release();
    await commit;
    await h.store.flush();
  }
  const shared = f.rt.store.items(f.t.id).filter((i) => i.kind === 'shared');
  assert.equal(shared.length, 1);
});
