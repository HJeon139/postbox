// Agents that start temporary agents without end are stopped by the room’s loop guard, as agents that wake each other are
// (#1614, server/children.mjs and endChain in server/side-threads.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOP_LIMIT } from '../../shared/limits.mjs';
import { setup, until } from './child-room.mjs';

test('a start counts toward the room’s loop guard, and is refused once the guard has stopped the chain', async () => {
  const r = setup();
  r.play.planner.push(async (c) => {
    r.rt.threads.patch(r.t.id, { hops: HOP_LIMIT });
    const said = await c.tools.start_agent({ task: 'Go on' });
    assert.equal(said.ok, false);
    c.text(`Refused: ${said.message}`);
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => r.store.items(r.t.id).some((/** @type {any} */ i) => /^Refused: /.test(i.text ?? '')), 'the refusal');
  assert.equal(r.child(), undefined);

  // One after another, each started by the last one’s result: the room is never quiet between them.
  const n = setup();
  /** @type {number[]} */
  const counts = [];
  const again = async (/** @type {any} */ c) => {
    counts.push(n.store.state.threads[n.t.id].hops);
    await c.tools.start_agent({ task: 'Again' });
    c.text('Started another.');
  };
  n.play.planner.push(again, again, again);
  n.rt.sendMessage(n.t.id, { text: '@planner go' });
  await until(() => n.results().length === 3, 'three results');
  assert.deepEqual(counts, [0, 1, 2]);
});
