// #2531: a turn another agent’s @-mention woke that thinks and then says nothing posted an agent item with no words,
// drawn as a thought row: live tests on 22 December 2026 saw it on Claude and Gemini. #2539 stopped such a turn from
// failing; it must post nothing either. Every harness’s thoughts reach the turn the same way (harness-text.mjs,
// thoughtStep), but each harness streams them in its own shape, so each mapper is driven here with its own recorded events.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startsReply } from '../server/reply-segment.mjs';
import * as arrange from './arrange.mjs';
import { choice, settle, setup } from './blocks-fixture.mjs';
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

/** critic hands work on, researcher’s status line @-mentions critic back, and critic’s turn it woke plays `third`. */
function woken(adapter, third) {
  adapter.next.push(async (c) => c.text('Over to you. @researcher check the numbers.'));
  adapter.next.push(async (c) => c.text('@critic #12 still waits on your report.'));
  adapter.next.push(third);
}

test('#2531: a turn an agent’s @-mention woke that thinks and then writes keeps its thought before its words', async () => {
  const { store, rt, adapter, t, critic } = room();
  woken(adapter, async (c) => {
    c.activity({ id: 'th1', label: 'Checking the report', state: 'done', kind: 'thought', detail: THOUGHT });
    c.text('The report is done.');
  });
  rt.sendMessage(t.id, { text: '@critic review the figure update' });
  await settle(rt);
  // Its reply goes back to researcher, whose answer wakes critic once more: the reply in question is the second.
  const replies = repliesOf(store, t, critic);
  assert.equal(replies[1].text, 'The report is done.');
  assert.deepEqual(
    replies[1].activity?.steps?.map((s) => s.kind),
    ['thought'],
  );
});

test('#2531: a turn an agent’s @-mention woke that thinks and then takes a step starts its reply at the step, the thought in it', async () => {
  const { store, rt, adapter, t, critic } = room();
  let live = null;
  woken(adapter, async (c) => {
    c.activity({ id: 'th1', label: 'Checking the report', state: 'done', kind: 'thought', detail: THOUGHT });
    assert.equal(repliesOf(store, t, critic).length, 1, 'the thought alone started no reply');
    c.activity({ id: 's1', label: 'Ran npm test', state: 'running' });
    live = repliesOf(store, t, critic)[1] ?? null;
    c.activity({ id: 's1', label: 'Ran npm test', state: 'done' });
  });
  rt.sendMessage(t.id, { text: '@critic review the figure update' });
  await settle(rt);
  assert.ok(live, 'the step started a reply while the turn ran');
  const replies = repliesOf(store, t, critic);
  assert.equal(replies.length, 2, JSON.stringify(replies));
  assert.deepEqual(
    replies[1].activity?.steps?.map((s) => s.id),
    ['th1', 's1'],
  );
  // A step with no words is a report that never came (#485): its reply fails, with Retry.
  assert.equal(replies[1].status, 'failed');
});

test('#2531: a turn an agent’s @-mention woke that thinks and then fails keeps its thought on the failed reply', async () => {
  const { store, rt, adapter, t, critic } = room();
  woken(adapter, async (c) => {
    c.activity({ id: 'th1', label: 'Checking the report', state: 'done', kind: 'thought', detail: `${THOUGHT}\n\n${'More of the thought. '.repeat(200)}` });
    throw new Error('The backend stopped.');
  });
  rt.sendMessage(t.id, { text: '@critic review the figure update' });
  await settle(rt);
  const replies = repliesOf(store, t, critic);
  assert.equal(replies.length, 2, JSON.stringify(replies));
  assert.equal(replies[1].status, 'failed');
  assert.equal(replies[1].error, 'The backend stopped.');
  const steps = replies[1].activity?.steps ?? [];
  assert.deepEqual(
    steps.map((s) => s.id),
    ['th1'],
  );
  // Folded as any reply’s steps are at its end (shared/step-fold.mjs): its thought cut short.
  assert.ok(steps[0].detail.length < THOUGHT.length + 4200, `${steps[0].detail.length} characters kept`);
});

test('#2531: an event’s turn that only thinks posts nothing, as an agent-woken one doesn’t', async () => {
  const { store, rt, adapter, t, critic } = room();
  adapter.next.push(async (c) => {
    c.tools.show_block({ block: choice });
    c.text('Pick where I report it.');
  });
  rt.sendMessage(t.id, { text: '@critic where should this go?' });
  await settle(rt);
  const block = store.items(t.id).find((i) => i.block?.id === choice.id);
  adapter.next.push(async (c) => c.activity({ id: 'th1', label: 'Noted', state: 'done', kind: 'thought', detail: THOUGHT }));
  rt.act(t.id, block.id, 'choose', { selected: ['issue'] });
  await settle(rt);
  assert.equal(adapter.calls.filter((x) => x.sessionId === critic.id).length, 2, 'the answer woke critic');
  assert.deepEqual(
    repliesOf(store, t, critic).map((i) => i.text),
    ['Pick where I report it.'],
    'no item for the event’s turn that only thought',
  );
});

test('#2531: a thought starts a reply only in a turn the person asked', () => {
  const asked = (entries, extra = {}) => ({ first: null, asked: { message: { entries, ...extra } } });
  const person = [{ source: 'message', from: 'you' }];
  const agent = [{ source: 'mention', from: 'researcher' }];
  const back = [{ source: 'mention', from: 'researcher', bounce: true }];
  const cases = [
    ['the person’s message', { kind: 'user', ...asked(person) }, true],
    ['the person’s Retry of an agent-woken turn', { kind: 'agent', ...asked(agent, { retry: true }) }, true],
    ['a host turn the person continued', { kind: 'agent', origin: { turnId: 'x' }, ...asked(agent) }, true],
    ['another agent’s @-mention', { kind: 'agent', ...asked(agent) }, false],
    ['a reply going back', { kind: 'agent', ...asked(back) }, false],
    ['an event: a block answered, a review, a scheduled wake', { kind: 'event', ...asked(person) }, false],
    ['its harness’s own turn: a job’s or a Monitor’s end', { kind: 'cli', first: null, asked: null }, false],
  ];
  for (const [name, turn, starts] of cases) {
    assert.equal(startsReply(turn, 'thought'), starts, name);
    assert.equal(startsReply(turn, null), true, `${name}: a step always starts one`);
  }
});

test('#2531: a whole thought shows in the working row, as a streamed one does', () => {
  // Claude Code’s thinking that came whole, with no deltas: the row is where it shows until a reply starts.
  const glimpses = [];
  const ctx = { status: (s) => s.glimpse && glimpses.push(s.glimpse), activity() {}, text() {}, reported() {}, quota() {}, state: {} };
  thinksOnly['Claude Code, a whole message'](ctx);
  assert.equal(glimpses.length, 1, JSON.stringify(glimpses));
  assert.ok(glimpses[0].length > 0);
});
