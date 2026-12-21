// A failed temporary agent whose hold ends with no turn of its own ending closes, and its parent hears (#2548): a Stop on a
// job its turn left on its host, or a host removed while its turn there waited to go on. One held by a card of its own
// reads the person’s answer first.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stopHostJob } from '../../server/remote/turns-jobs.mjs';
import { asked } from './child-asked.mjs';
import { childSession, turnsOf, until, waits } from './child-room.mjs';

test('#2548 one that failed with a job on its host closes at the person’s Stop on that job, though the host never confirms', async () => {
  /** @type {any} */
  let job;
  const { r, review } = asked(async () => {
    const se = childSession(r);
    job = { id: 'job-1', sessionId: se.id, threadId: se.threadId, command: 'npm test', startedAt: Date.now(), host: { hostId: 'h1', turn: 'ht-1' } };
    r.rt.sessions.update(se.id, { jobs: [job] });
    throw new Error('The model isn’t available.');
  });
  await review();
  await waits(r);
  // A link that takes the Stop, and never answers.
  r.rt.remote.hosts = { link: () => ({ connected: true, send: () => true }) };
  assert.deepEqual(stopHostJob(r.rt.remote, job), { ok: true });
  await r.gone();
  assert.equal(r.line().state, 'failed');
  assert.equal(r.results().length, 1);
});

test('#2548 one that failed while its turn waited to go on on its host closes once that host is removed', async () => {
  /** @type {any} */
  let h;
  const { r, review } = asked(async () => {
    // Its turn on the host was cut off, and waits to go on there (remote/turns-end.mjs).
    const resume = { why: 'interrupted', at: Date.now() };
    r.rt.sessions.update(childSession(r).id, { remoteTurn: { hostId: h.id, turn: 'ht-1', state: 'interrupted', at: Date.now(), resume } });
    throw new Error('The model isn’t available.');
  });
  h = r.rt.addHost({ name: 'host.example.com' });
  await review();
  await waits(r);
  assert.ok(childSession(r).remoteTurn?.resume, 'its turn to go on there holds it');
  await r.rt.removeHost(h.id);
  await r.gone();
  assert.equal(r.line().state, 'failed');
  assert.equal(r.results().length, 1);
});

/** A child whose turn showed a review of its own for the person, then failed. */
function ownReview() {
  const { r, review } = asked(async (c) => {
    const block = { id: 'own-1', type: 'review', version: 1, fallback: 'Read my draft', format: 'markdown', content: '# Draft', required: ['you'] };
    assert.equal(c.tools.show_block({ block }).ok, true);
    throw new Error('The model isn’t available.');
  });
  const own = () => r.store.items(r.child().child.topicId).find((/** @type {any} */ i) => i.block?.id === 'own-1');
  return { r, review, own };
}

for (const [how, values, action] of /** @type {const} */ ([
  ['approved', { verdict: 'approve' }, 'submit'],
  ['dismissed', {}, 'dismiss'],
])) {
  test(`#2548 one whose own review the person ${how} takes its turn with their answer before it closes`, async () => {
    const { r, review, own } = ownReview();
    await review();
    await waits(r);
    const before = turnsOf(r, 'child').length;
    r.rt.act(r.child().child.topicId, own().id, action, values);
    await r.gone();
    const answer = turnsOf(r, 'child')
      .slice(before)
      .find((/** @type {any} */ x) => JSON.stringify(x.m).includes('"blockId":"own-1"'));
    assert.ok(answer, 'it read the person’s answer before it left');
    await until(() => r.results().length === 1, 'its parent to hear');
  });
}
