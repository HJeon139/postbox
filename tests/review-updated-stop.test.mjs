// An author’s update of its review is checked again as the review’s turn decides it (server/review-updated.mjs): a
// Stop while it waits refuses it before anything reads the person’s unread answer, which a refusal over that answer
// would give and count as read (#123), in a turn that will never hear it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sleep } from './review-rereview-fixture.mjs';
import { room } from './review-updates-fixture.mjs';

test('an update stopped while it waits leaves the person’s answer unread, for the author’s next turn', async () => {
  /** @type {() => void} */
  let release = () => {};
  let busy = false;
  const s = room([], async (handle) => {
    if (handle !== 'author' || busy) return;
    busy = true;
    await new Promise((r) => (release = () => r(undefined)));
  });
  s.rt.sendMessage(s.t.id, { text: '@author go' });
  for (let i = 0; i < 200 && !busy; i++) await sleep(5);
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 3, text: 'Cut line 3.' }] }, 2);
  assert.equal(s.item().answer.read, false, 'it waits for the author’s turn');
  // In the turn that runs, as its call would be.
  const tools = s.rt.toolsFor(s.author.id, s.rt.running.turnOf(s.author.id));
  const update = tools.update_block({
    block: { id: 'plan', threads: [{ id: s.item().block.threads[0].id, status: 'addressed', comments: [{ text: 'Cut.' }] }] },
  });
  s.rt.stop(s.author.id, { by: 'you' });
  const r = await update;
  release();
  assert.deepEqual([r.ok, r.message], [false, 'Nothing was changed: the person stopped this turn.']);
  assert.equal(s.item().answer.read, false, 'the answer isn’t given to a turn that was stopped');
  await s.settle();
});
