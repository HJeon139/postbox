// #2531, the same class as a turn that only thinks (tests/thinking-only-turn.test.mjs): a turn whose only words are
// white space opened a reply with no words, an empty row under the message that woke it. Every harness passes such
// text on as it streams (Antigravity’s text_delta, Claude Code’s text_delta, Kiro’s message chunks, a completed Codex
// message), so each mapper is driven here with its own recorded events. Live tests of 22 December 2026 saw an empty item from
// Antigravity, whose harness streams no thoughts; its stored fields were gone, so this is one cause it could have had.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { settle, setup } from './blocks-fixture.mjs';
import { writesOnly } from './recorded-turns.mjs';

const BLANK = '\n\n';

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

for (const [name, writes] of Object.entries(writesOnly)) {
  test(`#2531: a turn an agent’s @-mention woke whose only words are blank posts nothing (${name})`, async () => {
    const { store, rt, adapter, t, critic } = room();
    adapter.next.push(async (c) => c.text('Over to you. @researcher check the numbers.'));
    adapter.next.push(async (c) => c.text('@critic #12 still waits on your report.'));
    adapter.next.push(async (c) => writes(BLANK)(c));
    rt.sendMessage(t.id, { text: '@critic review the figure update' });
    await settle(rt);
    assert.equal(adapter.calls.filter((x) => x.sessionId === critic.id).length, 2, 'the mention woke critic');
    assert.deepEqual(
      repliesOf(store, t, critic).map((i) => i.text),
      ['Over to you. @researcher check the numbers.'],
      'no item for the turn whose words were blank',
    );
    assert.deepEqual(
      store.items(t.id).filter((i) => i.status === 'failed'),
      [],
      'no failed reply',
    );
  });

  test(`#2531: blank words before a reply’s first words still go with them (${name})`, async () => {
    const { store, rt, adapter, t, critic } = room();
    adapter.next.push(async (c) => writes('\n    indented code\n')(c));
    rt.sendMessage(t.id, { text: '@critic review the figure update' });
    await settle(rt);
    assert.deepEqual(
      repliesOf(store, t, critic).map((i) => i.text),
      ['\n    indented code\n'],
    );
  });
}

test('#2531: blank words wait for the next words, which keep them', async () => {
  const { store, rt, adapter, t, critic } = room();
  adapter.next.push(async (c) => {
    c.text('\n');
    c.text('  ');
    c.text('The figure holds.');
    c.text('\n\n');
    c.text('Ship it.');
  });
  rt.sendMessage(t.id, { text: '@critic review the figure update' });
  await settle(rt);
  assert.deepEqual(
    repliesOf(store, t, critic).map((i) => i.text),
    ['\n  The figure holds.\n\nShip it.'],
  );
});

test('#2531: a turn the person asked whose only words are blank still fails, with one reply', async () => {
  const { store, rt, adapter, t, critic } = room();
  adapter.next.push(async (c) => c.text(BLANK));
  rt.sendMessage(t.id, { text: '@critic review the figure update' });
  await settle(rt);
  const replies = repliesOf(store, t, critic);
  assert.equal(replies.length, 1, JSON.stringify(replies));
  assert.equal(replies[0].status, 'failed');
  assert.equal(replies[0].error, '@critic’s turn ended without a reply.');
});
