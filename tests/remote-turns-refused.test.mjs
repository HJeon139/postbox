// A host’s tool call from a turn Postbox no longer runs (#612, #759): it’s refused, since nothing owns it, and a queued
// call’s agent, who heard “sent” from the shim once the daemon took it, finds the refusal waiting as a notice entry at
// its next turn, not lost without a word. Postbox hears a host while a turn needs it, so the late call comes during
// the agent’s next turn there. Over the real Claude Code adapter and tests/fake-daemon.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinConversation } from '../server/conversation-join.mjs';
import { STOPPED_TEXT } from '../server/remote/turns.mjs';
import { messageOf, rig, running, settled, starts, until } from './remote-turns-helpers.mjs';

const refusal = (r, id) => r.link.sent.find((m) => m.type === 'reply' && m.id === id);

test('#612 a queued call from a turn that has ended is refused, and its agent finds the refusal as a notice', async () => {
  const r = rig();
  const turn = await running(r);
  r.d.end(turn);
  await settled(r);
  const next = await running(r, 'again');
  r.link.hear({ type: 'tool', turn, id: 'late', name: 'define_term', args: { term: 'x', definition: 'y' } });
  await until(() => refusal(r, 'late'), 'the late call’s refusal');
  assert.deepEqual((({ ok, text }) => ({ ok, text }))(refusal(r, 'late')), { ok: false, text: STOPPED_TEXT });
  assert.equal(r.store.state.glossary[r.t.id]?.x, undefined);
  const notices = (r.store.state.inbox[r.se().id] ?? []).filter((e) => e.source === 'notice');
  assert.deepEqual(
    notices.map((e) => e.state),
    ['waiting'],
    'it waits to ride the agent’s next turn',
  );
  assert.match(notices[0].text, /define_term call from the host didn’t go through/);
  r.d.end(next);
  await settled(r);
});

test('#612 an asked call from a turn that has ended gets the refusal as its answer, and no notice', async () => {
  const r = rig();
  const turn = await running(r);
  r.d.end(turn);
  await settled(r);
  const next = await running(r, 'again');
  r.link.hear({ type: 'tool', turn, id: 'asked', name: 'search_assets', args: { query: 'whales' } });
  await until(() => refusal(r, 'asked'), 'the asked call’s refusal');
  assert.equal(refusal(r, 'asked').ok, false);
  assert.deepEqual(
    (r.store.state.inbox[r.se().id] ?? []).filter((e) => e.source === 'notice'),
    [],
  );
  r.d.end(next);
  await settled(r);
});

test('#612 a late call the host sends again is refused again, and leaves one notice', async () => {
  const r = rig();
  const turn = await running(r);
  r.d.end(turn);
  await settled(r);
  const next = await running(r, 'again');
  const call = { type: 'tool', turn, id: 'late', name: 'define_term', args: { term: 'x', definition: 'y' } };
  r.link.hear(call);
  await until(() => refusal(r, 'late'), 'the first refusal');
  r.link.hear(call);
  await until(() => r.link.sent.filter((m) => m.type === 'reply' && m.id === 'late').length === 2, 'the second refusal');
  assert.equal((r.store.state.inbox[r.se().id] ?? []).filter((e) => e.source === 'notice').length, 1);
  r.d.end(next);
  await settled(r);
});

test('#2217 an update from a host that leaves an answered review as it was is told to its agent, which would else wait for an answer', async () => {
  const r = rig();
  const turn = await running(r);
  const block = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'x', format: 'markdown', content: 'One.' };
  const call = (/** @type {string} */ id, /** @type {string} */ name, /** @type {any} */ b) => {
    r.link.hear({ type: 'tool', turn, id, name, args: { block: b } });
    return until(() => refusal(r, id), `${name}’s reply`);
  };
  const told = () => (r.se().context ?? []).filter((/** @type {string} */ c) => /update_block call/.test(c));
  await call('show', 'show_block', block);
  const item = () => r.store.items(r.t.id).find((i) => i.block?.id === 'plan');
  await call('title', 'update_block', { ...block, title: 'plan-2.md' });
  assert.deepEqual(told(), [], 'still waiting on the person, as it thinks');
  await r.rt.act(r.t.id, item().id, 'submit', { verdict: 'approve', comments: [] });
  r.rt.threads.patchItem(r.t.id, item().id, { answer: { ...item().answer, read: true } });
  await call('same', 'update_block', { ...block, title: 'plan-2.md' });
  assert.equal(told().length, 1);
  assert.match(
    told()[0],
    /^\[Postbox\] Your update_block call from the host went through: Nothing in plan changed, so it’s accepted: the person approved revision 1\./,
  );
  r.d.end(turn);
  // The person’s answer starts its next turn.
  await until(() => [...r.d.turns.keys()].some((id) => id !== turn), 'the answer’s turn');
  for (const id of [...r.d.turns.keys()]) if (id !== turn) r.d.end(id);
  await settled(r);
});

test('#1613 a host agent’s review that names nobody, in a turn its own wake started, wakes it to say who approves it', async () => {
  const r = rig();
  joinConversation(r.rt, r.t.id, r.rt.createPersona({ handle: 'critic', backend: 'claude-code' }).id);
  r.rt.delivery.send({ sessionId: r.se().id, threadId: r.t.id, source: 'scheduled', text: 'Go on.', message: { kind: 'wake', note: 'Go on.' } });
  await until(() => r.d.turns.size === 1, 'the wake’s turn');
  const [turn] = [...r.d.turns.keys()];
  await until(() => r.d.received.some((m) => m.type === 'read' && m.turn === turn), 'the turn to be read');
  const block = { id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'x', format: 'markdown', content: 'One.' };
  r.link.hear({ type: 'tool', turn, id: 'show', name: 'show_block', args: { block } });
  await until(() => refusal(r, 'show'), 'its refusal');
  assert.ok(!r.store.items(r.t.id).some((i) => i.kind === 'block'), 'it isn’t shown');
  r.d.end(turn);
  await until(() => [...r.d.turns.keys()].some((id) => id !== turn), 'the turn that says so');
  const said = messageOf(starts(r.d).at(-1));
  assert.match(said, /Your show_block call from the host didn’t go through: This review doesn’t say who must approve it/);
  assert.match(said, /critic/);
  for (const id of [...r.d.turns.keys()]) if (id !== turn) r.d.end(id);
  await settled(r);
});
