// An agent whose turn failed, and which then worked again on a turn the person didn’t start, such as its own scheduled
// wake (#2646; server/worked-past.mjs): it takes a teammate’s mention without the person dismissing the failure. The
// failure ends there only when its turn was the agent’s own wake. One that carried the person’s message stays their need,
// as waiting on them, since no later turn was given that message, and their Retry sends it again.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stoppedBy } from '../server/entry-starts.mjs';
import { agentState } from '../shared/agent-state.mjs';
import { boom, fine, wake } from './failed-wake-fixture.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

/** @alpha’s turn the person started fails, then its own scheduled wake goes well. */
async function personFailedThenWoke() {
  const f = setup();
  f.adapter.next.push(boom);
  f.rt.sendMessage(f.t.id, { text: '@alpha please build the report' });
  await settle(f.rt);
  assert.equal(f.store.state.sessions[f.alpha.id].state, 'failed', 'the first turn failed');
  await wake(f, fine);
  return f;
}

/** @alpha’s own scheduled wake fails, then its next wake goes well. */
async function wakeFailedThenWoke() {
  const f = setup();
  await wake(f, boom);
  assert.equal(f.store.state.sessions[f.alpha.id].state, 'failed', 'the wake failed');
  await wake(f, fine);
  return f;
}

const failedReply = (/** @type {any} */ f) => f.store.items(f.t.id).find((/** @type {any} */ x) => x.kind === 'agent' && x.status === 'failed');

test('#2646 a failure of a turn the person started stays their need after the agent’s own wake went well, as waiting on them', async () => {
  const f = await personFailedThenWoke();
  const se = f.store.state.sessions[f.alpha.id];
  assert.equal(agentState(se).state, 'you', `it waits on the person for their message, not ${se.state}`);
  assert.deepEqual([se.needs?.kind, se.needs?.itemId, se.needs?.workedSince], ['failed', failedReply(f).id, true]);
  assert.equal(stoppedBy(se), null, 'nothing tells its teammates it waits for the person');
});

test('#2646 …and a teammate’s mention starts its turn, without the person dismissing the failure', async () => {
  const f = await personFailedThenWoke();
  f.adapter.next.push(async (c) => c.text('@alpha please check the numbers.'));
  f.adapter.next.push(async (c) => c.text('Checked them.'));
  f.rt.sendMessage(f.t.id, { text: '@beta ask alpha' });
  await settle(f.rt);
  await settle(f.rt);
  const fromBeta = f.adapter.calls.filter((c) => c.sessionId === f.alpha.id && c.parts.some((p) => /check the numbers/.test(p.text ?? '')));
  assert.equal(fromBeta.length, 1, 'beta’s mention reached alpha');
  assert.equal(f.store.state.sessions[f.alpha.id].needs?.itemId, failedReply(f).id, 'and the person’s message still waits on them');
});

test('#2646 …and Retry sends the person’s message again, and its good end ends the need', async () => {
  const f = await personFailedThenWoke();
  const failed = failedReply(f);
  f.adapter.next.push(async (c) => c.text('The report is built.'));
  await f.rt.retry(f.t.id, failed.id);
  await settle(f.rt);
  const last = f.adapter.calls.at(-1);
  assert.ok(last.sessionId === f.alpha.id && last.parts.some((p) => /please build the report/.test(p.text ?? '')), 'Retry sent the message again');
  const se = f.store.state.sessions[f.alpha.id];
  assert.deepEqual([se.state, se.needs], ['idle', null]);
});

test('#2646 …and it stays the need when the need is read again, as a release or a restart reads it', async () => {
  const f = await personFailedThenWoke();
  const need = f.rt.turnService.asks.nextNeed(f.store.state.sessions[f.alpha.id]);
  assert.deepEqual([need?.itemId, need?.workedSince], [failedReply(f).id, true], 'the person’s message still waits on them');
  assert.equal(f.rt.turnService.asks.stateFor(need), 'needs');
});

test('#2646 a teammate’s message its failed turn carried stays the need too: no later turn was given it', async () => {
  const f = setup();
  f.adapter.next.push(async (c) => c.text('@alpha please check the numbers.'));
  f.adapter.next.push(boom);
  f.rt.sendMessage(f.t.id, { text: '@beta ask alpha' });
  await settle(f.rt);
  await settle(f.rt);
  assert.equal(f.store.state.sessions[f.alpha.id].state, 'failed', 'alpha’s turn failed');
  await wake(f, fine);
  const se = f.store.state.sessions[f.alpha.id];
  assert.deepEqual([se.state, se.needs?.itemId], ['needs', failedReply(f).id]);
});

test('#2646 a failure of the agent’s own wake ends once a later wake goes well, and its reply keeps Retry', async () => {
  const f = await wakeFailedThenWoke();
  const se = f.store.state.sessions[f.alpha.id];
  assert.deepEqual([se.state, se.needs], ['idle', null]);
  assert.equal(stoppedBy(se), null);
  const failed = failedReply(f);
  assert.ok(failed.ownWake && !failed.dismissed, 'the failed reply stays, with its Retry');
});

test('#2646 …and it stays ended when the need is read again, as an answered card’s release reads it', async () => {
  const f = await wakeFailedThenWoke();
  assert.equal(f.rt.turnService.asks.nextNeed(f.store.state.sessions[f.alpha.id]), null, 'the failed reply is no longer its need');
  await wake(f, async (c) => {
    c.tools.show_block({ block: { id: 'which', type: 'choice', version: 1, fallback: 'Which run?', options: [{ id: 'a', label: 'A' }] } });
  });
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

test('#2646 the person’s next message after a failure moves on: its good end leaves nothing failed', async () => {
  const f = setup();
  f.adapter.next.push(boom);
  f.rt.sendMessage(f.t.id, { text: '@alpha please build the report' });
  await settle(f.rt);
  f.adapter.next.push(async (c) => c.text('On it, and done.'));
  f.rt.sendMessage(f.t.id, { text: '@alpha try it another way' });
  await settle(f.rt);
  const se = f.store.state.sessions[f.alpha.id];
  assert.deepEqual([se.state, se.needs], ['idle', null]);
});

test('#2646 a failure of a turn Claude Code started itself needs no one once the agent works again', async () => {
  const f = setup();
  f.adapter.next.push(boom);
  f.rt.sendMessage(f.t.id, { text: '@alpha please build the report' });
  await settle(f.rt);
  // Marked as a turn Claude Code started itself, as live-process.mjs’s cliTurn leaves its failed reply (#2188): Retry
  // has nothing to send again (turn-marks.mjs, CLI_STARTED), so it’s never the person’s to retry.
  f.rt.threads.patchItem(f.t.id, failedReply(f).id, { asked: { cli: true } });
  await wake(f, fine);
  const se = f.store.state.sessions[f.alpha.id];
  assert.deepEqual([se.state, se.needs ?? null], ['idle', null], 'no “needs you” whose Retry would refuse');
});
