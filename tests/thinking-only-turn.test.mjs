// #2531: a turn another agent’s @-mention woke that thinks and then says nothing posted an agent item with no words,
// drawn as a thought row: live tests on 22 December 2026 saw it on Claude and Gemini. #2539 stopped such a turn from
// failing; it must post nothing either. Every harness’s thoughts reach the turn the same way (harness-text.mjs,
// thoughtStep), but each harness streams them in its own shape, so each mapper is driven here with its own recorded events.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { settle, setup } from './blocks-fixture.mjs';
import { thinksOnly } from './recorded-turns.mjs';

const THOUGHT = 'Nothing here is mine to do; the report is still running.';

/** Each harness’s path for a thought, from its recordings (recorded-turns.mjs), and a thought step as a mock makes one. */
const HARNESSES = {
  ...thinksOnly,
  'a thought step': (c) => c.activity({ id: 'th1', label: 'Nothing to add', state: 'done', kind: 'thought', detail: THOUGHT }),
};

/** critic and researcher in one room; critic hands work on, and researcher’s status line @-mentions critic back. */
function room() {
  const f = setup();
  const other = f.rt.createPersona({ handle: 'researcher' });
  f.rt.ensureSession(f.t.id, other.id);
  const critic = arrange.sessionsIn(f.rt, f.t.id).find((x) => x.handle === 'critic');
  return { ...f, critic };
}

/** critic’s replies in the thread. */
const repliesOf = (store, t, critic) => store.items(t.id).filter((i) => i.kind === 'agent' && i.sessionId === critic.id);

for (const [name, think] of Object.entries(HARNESSES))
  test(`#2531: a turn an agent’s @-mention woke that only thinks posts nothing (${name})`, async () => {
    const { store, rt, adapter, t, critic } = room();
    adapter.next.push(async (c) => c.text('Over to you. @researcher check the numbers.'));
    adapter.next.push(async (c) => c.text('@critic #12 still waits on your report.'));
    adapter.next.push(async (c) => think(c));
    rt.sendMessage(t.id, { text: '@critic review the figure update' });
    await settle(rt);
    assert.equal(adapter.calls.filter((x) => x.sessionId === critic.id).length, 2, 'the mention woke critic');
    assert.deepEqual(
      repliesOf(store, t, critic).map((i) => i.text),
      ['Over to you. @researcher check the numbers.'],
      `no item for the turn that only thought: ${JSON.stringify(repliesOf(store, t, critic).map((i) => i.activity?.steps?.map((s) => s.kind)))}`,
    );
    assert.deepEqual(
      store.items(t.id).filter((i) => i.status === 'failed'),
      [],
      'no failed reply',
    );
    assert.notEqual(store.state.sessions[critic.id].needs?.kind, 'failed', 'the person isn’t asked to act');
  });

test('#2531: a turn that thinks and then writes keeps its thought before its words', async () => {
  const { store, rt, adapter, t, critic } = room();
  adapter.next.push(async (c) => {
    c.activity({ id: 'th1', label: 'Checking the figure', state: 'done', kind: 'thought', detail: THOUGHT });
    c.text('The figure holds.');
  });
  rt.sendMessage(t.id, { text: '@critic review the figure update' });
  await settle(rt);
  const [reply] = repliesOf(store, t, critic);
  assert.equal(reply.text, 'The figure holds.');
  assert.deepEqual(
    reply.activity?.steps?.map((s) => s.kind),
    ['thought'],
  );
});

test('#2531: a turn that thinks and then calls a tool shows the thought with the step', async () => {
  const { store, rt, adapter, t, critic } = room();
  adapter.next.push(async (c) => {
    c.activity({ id: 'th1', label: 'Checking the figure', state: 'done', kind: 'thought', detail: THOUGHT });
    c.activity({ id: 's1', label: 'Ran npm test', state: 'done' });
    c.text('Tests pass.');
  });
  rt.sendMessage(t.id, { text: '@critic review the figure update' });
  await settle(rt);
  const [reply] = repliesOf(store, t, critic);
  assert.deepEqual(
    reply.activity?.steps?.map((s) => s.id),
    ['th1', 's1'],
  );
});

test('#2531: a turn the person asked that only thinks still fails, its thoughts on the failed reply', async () => {
  const { store, rt, adapter, t, critic } = room();
  adapter.next.push(async (c) => c.activity({ id: 'th1', label: 'Nothing to add', state: 'done', kind: 'thought', detail: THOUGHT }));
  rt.sendMessage(t.id, { text: '@critic review the figure update' });
  await settle(rt);
  const replies = repliesOf(store, t, critic);
  assert.equal(replies.length, 1, JSON.stringify(replies));
  assert.equal(replies[0].status, 'failed');
  assert.equal(replies[0].error, '@critic’s turn ended without a reply.');
  assert.deepEqual(
    replies[0].activity?.steps?.map((s) => s.kind),
    ['thought'],
  );
  assert.equal(store.state.sessions[critic.id].needs?.kind, 'failed');
});

test('#2531: a turn the person asked shows its first thought in its reply while it runs', async () => {
  // The reply shows a turn’s thoughts as they’re written (designs/intent.md): only a turn that may end quietly holds
  // them back until it writes or takes a step.
  const { store, rt, adapter, t, critic } = room();
  let go = () => {};
  const held = new Promise((resolve) => {
    go = resolve;
  });
  adapter.next.push(async (c) => {
    c.activity({ id: 'th1', label: 'Checking the figure', state: 'running', kind: 'thought', detail: THOUGHT });
    await held;
    c.text('The figure holds.');
  });
  rt.sendMessage(t.id, { text: '@critic review the figure update' });
  for (let i = 0; i < 100 && !adapter.calls.length; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(repliesOf(store, t, critic).length, 1, 'the thought started its reply');
  go();
  await settle(rt);
  assert.deepEqual(
    repliesOf(store, t, critic).map((i) => i.text),
    ['The figure holds.'],
  );
});
