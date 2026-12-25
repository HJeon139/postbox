// An agent whose turn failed, and which then worked again on a turn the person didn’t start, such as its own scheduled
// wake, isn’t failed any more: its last turn went well, so a teammate’s mention starts its next turn rather than
// waiting for the person to dismiss the old failure (#2646). The failed reply keeps its Retry in the room.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stoppedBy } from '../server/entry-starts.mjs';
import { fireScheduledWake } from '../server/scheduled-wakes.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

/** @alpha’s turn fails, then its own scheduled wake runs and goes well. */
async function failedThenWoke() {
  const f = setup();
  f.adapter.next.push(async () => {
    throw new Error('The agent stopped: something went wrong.');
  });
  f.rt.sendMessage(f.t.id, { text: '@alpha go on' });
  await settle(f.rt);
  assert.equal(f.store.state.sessions[f.alpha.id].state, 'failed', 'the first turn failed');
  const sc = f.rt.schedule(f.alpha.id, { inMs: 60_000, note: 'Check the run.' });
  clearTimeout(f.rt.timers.get(sc.id));
  f.adapter.next.push(async (c) => c.text('Checked: the run is fine.'));
  fireScheduledWake(f.rt, sc);
  await settle(f.rt);
  return f;
}

test('#2646 a failed agent whose own wake then went well isn’t failed, and needs no one for it', async () => {
  const f = await failedThenWoke();
  const se = f.store.state.sessions[f.alpha.id];
  assert.equal(se.state, 'idle', `its last turn went well, not ${se.state}`);
  assert.equal(se.needs, null);
  assert.equal(stoppedBy(se), null, 'nothing says it waits for the person');
  const failed = f.store.items(f.t.id).find((x) => x.kind === 'agent' && x.status === 'failed');
  assert.ok(failed && !failed.dismissed, 'the failed reply stays, with its Retry');
});

test('#2646 …so a teammate’s mention starts its turn, without the person dismissing the failure', async () => {
  const f = await failedThenWoke();
  f.adapter.next.push(async (c) => c.text('@alpha please check the numbers.'));
  f.adapter.next.push(async (c) => c.text('Checked them.'));
  f.rt.sendMessage(f.t.id, { text: '@beta ask alpha' });
  await settle(f.rt);
  await settle(f.rt);
  const fromBeta = f.adapter.calls.filter((c) => c.sessionId === f.alpha.id && c.parts.some((p) => /check the numbers/.test(p.text ?? '')));
  assert.equal(fromBeta.length, 1, 'beta’s mention reached alpha');
});

test('#2646 …and it stays not failed when its need is read again, as an answered card’s release reads it', async () => {
  const f = await failedThenWoke();
  const se = f.store.state.sessions[f.alpha.id];
  // The good wake didn’t move on, so it still keeps the failed turn: only the end it saved puts the failure behind it.
  assert.equal(f.rt.turnService.asks.nextNeed(se), null, 'the failed reply is no longer its need');
  // Its next wake asks the person something, and the person answers it: the release reads the need again.
  const sc = f.rt.schedule(f.alpha.id, { inMs: 60_000, note: 'Ask which run.' });
  clearTimeout(f.rt.timers.get(sc.id));
  f.adapter.next.push(async (c) => {
    c.tools.show_block({ block: { id: 'which', type: 'choice', version: 1, fallback: 'Which run?', options: [{ id: 'a', label: 'A' }] } });
  });
  fireScheduledWake(f.rt, sc);
  await settle(f.rt);
  const card = f.store.items(f.t.id).find((x) => x.kind === 'block' && x.block.id === 'which');
  assert.equal(f.store.state.sessions[f.alpha.id].needs?.itemId, card?.id, 'its choice is the need');
  const states = new Set();
  const off = f.store.subscribe(() => states.add(f.store.state.sessions[f.alpha.id].state));
  f.rt.act(f.t.id, card.id, 'choose', { selected: ['a'] });
  await settle(f.rt);
  off();
  assert.ok(!states.has('failed'), `answering it never set it back to failed: ${[...states].join(', ')}`);
  assert.equal(f.store.state.sessions[f.alpha.id].state, 'idle');
});
