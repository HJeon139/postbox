// What the review of #377 asked for: a turn in an old side thread posts its mentions once.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

/** The fixture’s room with @gamma added: three agents. */
function three() {
  const f = setup();
  f.rt.ensureSession(f.t.id, f.c.id);
  const gamma = arrange.sessionsIn(f.rt, f.t.id).find((x) => x.handle === 'gamma');
  return { ...f, gamma };
}
/** A side thread as the code before #372 made it. */
const oldSide = (rt, t) =>
  arrange.putThread(rt, {
    id: 'th_old',
    projectId: 'p1',
    title: '@alpha ↔ @beta',
    kind: 'side',
    parentId: t.id,
    pair: 'alpha|beta',
    woke: 'beta',
    members: [],
    lastSpeaker: null,
    hops: 0,
    queue: [],
    createdAt: Date.now(),
  });

test('#372 a turn in an old side thread that mentions two agents posts its message in the conversation once', async () => {
  const { store, rt, adapter, t, alpha } = three();
  const old = oldSide(rt, t);
  adapter.next.push(async (c) => c.text('@beta @gamma the fix is in.'));
  rt.turnService.run(alpha.id, { kind: 'user', text: 'carry on' }, { threadId: old.id });
  await settle(rt);
  // Alpha’s own turn’s messages, not those of the turns beta’s and gamma’s answers start by going back to it (#1518).
  const posted = store.items(t.id).filter((x) => x.kind === 'agent' && x.handle === 'alpha' && !x.woke);
  assert.deepEqual(
    posted.map((x) => x.text),
    ['@beta @gamma the fix is in.'],
  );
});

test('#372, #1518 a woken agent with more than agents’ messages is told its reply reaches the waker only by an @-mention', async () => {
  const { formatMessage } = await import('../server/adapters/guide.mjs');
  // A turn of agents’ messages alone is given turn-input.mjs’s text, whose reply goes back (tests/reply-goes-back.test.mjs).
  assert.match(
    formatMessage({ kind: 'agent', from: '@alpha', text: 'Check the totals.' }),
    /^\[Postbox\] @alpha wrote to you\. Your reply posts here\. This turn has other messages too, so your reply reaches @alpha only if you @-mention them/,
  );
});
