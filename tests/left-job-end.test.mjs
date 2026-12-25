// A job its agent's own command left running (#1606) ends: its note that it still runs is taken back, so the turn its
// end starts reads only that it ended (#1614; designs/architecture/background-processes.md, “What an Antigravity command
// leaves running”). The process tests in tests/process/agy-leftovers.test.mjs drive the rest with real processes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { setup } from './side-threads-fixture.mjs';

test('a left job’s end takes back its note that it still runs, and leaves another’s', async () => {
  const f = setup(new Store(null));
  const se = f.alpha;
  f.rt.sessions.tell(se.id, 'Something else the agent should read.');
  const turn = { sessionId: se.id, id: 'turn_1', threadId: f.t.id, first: null, keepJobs: new Set(), keptAny: false };
  f.rt.recordJob(turn, { id: 'left-1', toolUseId: 'x', label: 'sleep', command: 'sleep 300', state: 'running' });
  f.rt.recordJob(turn, { id: 'left-1', kept: true, left: true, groups: [{ pgid: 999_999, command: null }] });
  const context = () => f.store.state.sessions[se.id].context ?? [];
  assert.ok(context().some((x) => x.includes('job left-1 (') && x.includes('is still running')));
  // Its wake is held here, so no turn takes the notes before they’re read; the process tests deliver it.
  /** @type {any[]} */
  const woke = [];
  f.rt.delivery.send = (/** @type {any} */ e) => woke.push(e);
  f.rt.endJob(se.id, 'left-1', 'done');
  assert.equal(woke.length, 1);
  assert.equal(
    context().some((x) => x.includes('job left-1 (') && x.includes('is still running')),
    false,
  );
  assert.ok(context().includes('[Postbox] Something else the agent should read.'), 'another note stays');
  clearInterval(f.rt.keptPoll);
  await f.store.close();
});
