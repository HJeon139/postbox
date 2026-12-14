// What an agent’s own recovery keeps while something waits on the person until answered (#2221, designs/review-state.md,
// “The person’s need”): its failure, which it retries itself, never starts to ring, and Dismiss lets what waited go.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dismissFailed, releaseNeed } from '../server/card-needs.mjs';
import { withQuota, withTransient } from '../server/harness-failure.mjs';
import * as arrange from './arrange.mjs';
import { room, WHY } from './review-required-fixture.mjs';

const FAILURES = {
  'its provider': () => withTransient(new Error('Overloaded.'), 529),
  'its quota': () => withQuota(new Error('Out of quota.'), { until: Date.now() + 1e7 }),
};
const config = { retryAfter: () => {} };
const failedReply = (/** @type {any} */ s) => s.store.items(s.t.id).findLast((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed');

for (const [what, error] of Object.entries(FAILURES)) {
  test(`an agent waiting for ${what} doesn’t ring for that once the person reads its mention`, async () => {
    const s = room({ required: ['critic'], config });
    await s.settle();
    const ask = arrange.post(s.rt, s.t.id, {
      kind: 'agent',
      sessionId: s.se('perf').id,
      personaId: s.who('perf'),
      handle: 'perf',
      text: 'Which?',
      status: 'done',
      asks: [],
    });
    s.rt.sendMessage(s.t.id, { text: '@perf go on' });
    await s.settle();
    await s.end('perf', error());
    assert.equal(s.se('perf').needs?.kind, 'mention');
    s.rt.threads.patchItem(s.t.id, ask.id, { asksSeen: true });
    releaseNeed(s.rt, s.se('perf'), ask.id);
    assert.deepEqual([s.se('perf').needs, s.se('perf').state], [null, 'failed']);
    await s.done();
  });
}

test('an agent whose failure waits to be tried again takes the newer ask once the person dismisses it', async () => {
  const s = room({ required: ['critic'], config });
  await s.settle();
  await s.end('critic', FAILURES['its provider']());
  await s.revise();
  await s.settle();
  assert.equal(s.asks().critic, 1, 'it waits for the retry');
  dismissFailed(s.rt, s.t.id, failedReply(s).id);
  await s.settle();
  assert.equal(s.asks().critic, 2);
  await s.review('critic', 'request_changes', WHY);
  assert.equal(s.told('no_review').length, 0);
  await s.done();
});

test('the person’s name is known before a review of theirs is drawn, so no page calls them someone else', async () => {
  const s = room({ required: ['you'] });
  /** @type {string[]} */
  const order = [];
  const patch = s.rt.threads.patchItem.bind(s.rt.threads);
  s.rt.threads.patchItem = (/** @type {any[]} */ ...a) => {
    order.push('drawn');
    return patch(...a);
  };
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] }, 1, { id: 'pn_sam', keep: () => order.push('known') });
  assert.equal(order[0], 'known');
});
