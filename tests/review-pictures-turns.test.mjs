// Which turns carry a review’s pictures (#2581): those of an agent that owes a review its word, in any thread of the
// conversation; and a turn that never reached its agent gives them back, so the next one carries them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { room } from './review-pictures-room.mjs';

test('a turn that fails before it reaches its agent gives its pictures back, so its Retry carries them', async () => {
  const f = await room(undefined, undefined, {
    before: (adapter) =>
      adapter.queue('beta', async () => {
        throw new Error('The CLI could not start.');
      }),
  });
  assert.deepEqual(
    f.asked().message.pictures.given.map((p) => p.name),
    ['chart.png'],
  );
  assert.equal(f.rt.s.sessions[f.sb.id].reviewPictures?.[f.item().id], undefined, 'not noted as given');
  const failed = f.rt.store.items(f.t.id).findLast((i) => i.status === 'failed');
  await f.rt.retry(f.t.id, failed.id);
  await f.idle();
  const retried = f.turnsOf('beta').at(-1);
  assert.notEqual(retried, f.asked());
  assert.deepEqual(
    retried.message.pictures?.given.map((p) => p.name),
    ['chart.png'],
  );
});

test('a turn stopped before it reaches its agent gives its pictures back to the next turn', async () => {
  const f = await room(undefined, undefined, {
    before: (adapter, { rt, sb }) =>
      adapter.queue('beta', async (ctx) => {
        const stopped = new Promise((ok) => ctx.signal.addEventListener('abort', ok));
        arrange.stopTurn(rt, sb.id);
        await stopped;
        assert.equal(arrange.running(rt, sb.id), false, 'stopped');
      }),
  });
  await f.idle();
  assert.equal(f.rt.store.items(f.t.id).filter((i) => i.status === 'failed').length, 0, 'stopped, not failed');
  assert.equal(f.rt.s.sessions[f.sb.id].reviewPictures?.[f.item().id], undefined, 'not noted as given');
  await f.during('beta');
  assert.deepEqual(
    f
      .turnsOf('beta')
      .at(-1)
      .message.pictures?.given.map((p) => p.name),
    ['chart.png'],
  );
});

test('a review in a topic thread of the conversation sends its pictures to a turn in the conversation', async () => {
  const f = await room();
  const root = f.rt.store.items(f.t.id).find((i) => i.kind === 'user');
  const topic = f.rt.startTopic(f.t.id, root.id).threadId;
  const shown = new Promise((ok, fail) =>
    f.adapter.queue('alpha', async (c) => f.mcp(c, f.sa, 'show_block', { block: f.block(undefined, ['chart.png'], 'viz-topic') }).then(ok, fail)),
  );
  arrange.wake(f.rt, f.sb.id, 'alpha', 'Show it here.', { replyIn: topic });
  assert.equal((await shown).result.isError, false);
  await f.idle();
  const inTopic = f.rt.store.items(topic).find((i) => i.block?.id === 'viz-topic');
  assert.ok(inTopic, 'shown in the topic thread');
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  await f.during('beta');
  const { message } = f.turnsOf('beta').at(-1);
  assert.deepEqual([...new Set(message.pictures?.given.map((p) => p.blockId))].sort(), ['viz', 'viz-topic']);
});

test('a reviewer that has given its word gets no pictures of that revision', async () => {
  const f = await room();
  const approved = await f.during('beta', (c) => f.mcp(c, f.sb, 'review_block', { blockId: 'viz', verdict: 'approve' }));
  assert.equal(approved.result.isError, false, approved.result.content[0].text);
  arrange.setSession(f.rt, f.sb.id, { reviewPictures: {} });
  await f.during('beta');
  assert.equal(f.turnsOf('beta').at(-1).message.pictures, undefined);
});

test('a backend that starts its conversation over gets the pictures again at its next turn', async () => {
  const f = await room(undefined, undefined, { before: (adapter) => adapter.queue('beta', async (ctx) => ctx.saveState({ claudeSessionId: 'c1' })) });
  assert.equal(f.asked().message.pictures.given.length, 1);
  // A resume that failed, say: the adapter clears its conversation’s id, and the next run starts a new one.
  await f.during('beta', async (ctx) => ctx.saveState({ claudeSessionId: null }));
  assert.equal(f.turnsOf('beta').at(-1).message.pictures, undefined, 'that turn had nothing due');
  await f.during('beta');
  assert.deepEqual(
    f
      .turnsOf('beta')
      .at(-1)
      .message.pictures?.given.map((p) => p.name),
    ['chart.png'],
  );
});

test('the turn that starts its conversation over keeps the pictures it carried into the new one', async () => {
  const f = await room(undefined, undefined, {
    before: (adapter) =>
      adapter.queue('beta', async (ctx) => {
        ctx.saveState({ claudeSessionId: 'c1' });
        ctx.saveState({ claudeSessionId: 'c2' }); // too large to go on: started over, with this turn’s message
      }),
  });
  assert.equal(f.asked().message.pictures.given.length, 1);
  await f.during('beta');
  assert.equal(f.turnsOf('beta').at(-1).message.pictures, undefined);
});
