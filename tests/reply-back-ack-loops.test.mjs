// #1591: agents kept answering each other’s replies with nothing to add, in five UAT runs in two days. The turns here
// are recorded in tests/fixtures/uat/ack-loops-2026-11-23.json, cut from the event logs of the batch 9–10 UAT’s two
// rooms (assets-room and holdstill), which both stopped at the run’s turn cap. They aren’t replays: each agent plays
// its own recorded replies in order, as the room wakes it, and reacts where it did in the run
// (tests/bounce-loop-fixture.mjs). The player’s limit of 40 turns is what a test that still loops runs into.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noteAnswer } from '../server/empty-reply.mjs';
import { endedExchange } from '../server/reply-back.mjs';
import { hitLimit, playsFrom, playsWith, room, settle } from './bounce-loop-fixture.mjs';

const replies = (store, t) => store.items(t.id).filter((i) => i.kind === 'agent' && i.text?.trim());
/** A turn with nothing to write, which ends the exchange. */
const END = { text: '' };
const turnsOf = (adapter) => adapter.calls.map((c) => c.handle).join(' ');

// Two of the recorded loops were an agent reacting ✅ and then naming the agent it reacted to, in “I reacted ✅ to
// @critic’s acknowledgment.” Postbox held that name until the owner ruled that an @-mention always wakes (26 November
// 2026), so now every one wakes, and only the agents can end these two; the player’s limit
// stops them here. The player repeats an agent’s last recorded reply once they run out.
for (const [room_, plays, ask, named] of [
  [
    'assets-room',
    () => ({ researcher: playsFrom('assets-room', 'researcher', 44), critic: playsFrom('assets-room', 'critic', 45) }),
    '@researcher quote Postbox’s refusal of your stale write word for word',
    'critic',
  ],
  [
    'holdstill',
    () => ({ developer: playsWith('holdstill', 'developer', 'researcher', 9), researcher: playsWith('holdstill', 'researcher', 'developer', 10) }),
    '@developer show a small app',
    'researcher',
  ],
]) {
  test(`#1591: an agent that reacts, then names the agent it reacted to, wakes it every time, up to the player’s limit (${room_})`, async () => {
    const { rt, adapter, t } = room(plays());
    rt.sendMessage(t.id, { text: ask });
    await settle(rt);
    assert.ok(hitLimit(adapter), turnsOf(adapter));
    assert.ok(adapter.calls.filter((c) => c.handle === named).length > 5, turnsOf(adapter));
  });
}

test('#1591: after a reaction to one agent’s reply, an @-mention of another agent still hands off', async () => {
  const plays = {
    critic: [{ text: '@alpha check the counts.' }, { text: 'Thanks. @beta, your turn: check the table.', react: true }],
    alpha: [{ text: 'alpha: the counts hold.' }],
    beta: [{ text: 'beta: the table holds.' }],
  };
  const { rt, adapter, t } = room(plays);
  rt.sendMessage(t.id, { text: '@critic have alpha check the counts, then beta the table' });
  await settle(rt);
  assert.ok(
    adapter.calls.some((c) => c.handle === 'beta' && c.text.includes('your turn: check the table')),
    turnsOf(adapter),
  );
});

test('#1591: a 👍 on a direct request doesn’t stop a question to the agent that asked', async () => {
  // critic was asked, and its mention of alpha wakes it, as every mention does.
  const plays = {
    alpha: [{ text: '@critic please review wordcount.py.' }, { text: 'The one in src/.' }],
    critic: [{ text: '@alpha which wordcount.py, the one in src/ or in tools/?', react: true }, { text: '' }],
  };
  const { rt, adapter, t } = room(plays);
  rt.sendMessage(t.id, { text: '@alpha ask critic for a review' });
  await settle(rt);
  assert.ok(
    adapter.calls.some((c) => c.handle === 'alpha' && c.text.includes('which wordcount.py')),
    turnsOf(adapter),
  );
});

test('#1591: agents at work still answer each other, however many replies came back before (#1523)', async () => {
  // A review loop: critic finds something each round and alpha fixes it. No one @-mentions after the first request.
  const work = (text) => ({ text, step: true });
  const plays = {
    alpha: [
      { text: '@critic please review wordcount.py.' },
      work('Fixed the tabs case.'),
      work('Fixed the empty file case.'),
      { text: 'Thanks.' },
      { text: 'Bye.' },
    ],
    critic: [work('Tabs count as words.'), work('An empty file prints nothing.'), work('Both hold now.'), { text: 'Any time.' }, END],
  };
  const { store, rt, adapter, t } = room(plays);
  rt.sendMessage(t.id, { text: '@alpha ask critic for a review' });
  await settle(rt);
  // Then the pleasantries, each delivered too, until critic has nothing to write.
  assert.equal(turnsOf(adapter), 'alpha critic alpha critic alpha critic alpha critic alpha critic');
  const went = replies(store, t).map((i) => [i.text, i.wentBack]);
  assert.deepEqual(went.slice(1), [
    ['Tabs count as words.', ['alpha']],
    ['Fixed the tabs case.', ['critic']],
    ['An empty file prints nothing.', ['alpha']],
    ['Fixed the empty file case.', ['critic']],
    ['Both hold now.', ['alpha']],
    ['Thanks.', ['critic']],
    ['Any time.', ['alpha']],
    ['Bye.', ['critic']],
  ]);
});

// Exchanges that depend on a reply that only writes reaching the other agent, with no @-mention (the review of PR #1724).
const heard = (adapter, handle, text) => adapter.calls.some((c) => c.handle === handle && c.text.includes(text));
const CUT_CASES = [
  {
    name: 'a follow-up question, and its answer',
    ask: '@alpha ask beta which file holds the changelog',
    plays: {
      alpha: [{ text: '@beta which file holds the changelog?' }, { text: 'Which section?' }, END],
      beta: [{ text: 'It’s CHANGELOG.md.' }, { text: 'Under Unreleased.' }],
    },
    reaches: [
      ['beta', 'Which section?'],
      ['alpha', 'Under Unreleased.'],
    ],
  },
  {
    name: 'a reviewer’s “Looks good, ship it.” after a fix',
    ask: '@alpha build it and get critic’s review',
    plays: {
      alpha: [{ text: '@critic please review wordcount.py.', step: true }, { text: 'Fixed both.', step: true }, { text: 'Shipped.', step: true }, END],
      critic: [{ text: 'Two problems: tabs and empty files.', step: true }, { text: 'Looks good, ship it.' }, END],
    },
    reaches: [['alpha', 'Looks good, ship it.']],
  },
  {
    name: 'the answer to a clarifying question',
    ask: '@alpha have beta add the changelog entry',
    plays: {
      alpha: [{ text: '@beta add the entry for the fix to the changelog.' }, { text: 'Under Unreleased.' }, END],
      beta: [{ text: 'Which section does it go under?' }, { text: 'Added it under Unreleased.', step: true }],
    },
    reaches: [['beta', 'Under Unreleased.']],
  },
  {
    name: 'a hand-off in words, with no @',
    ask: '@alpha have beta draft the plan, then run the tests',
    plays: {
      alpha: [{ text: '@beta draft the plan.' }, { text: 'Good. beta, now run the tests and report.' }, END],
      beta: [
        { text: 'Drafted the plan.', step: true },
        { text: 'Tests pass.', step: true },
      ],
    },
    reaches: [['beta', 'now run the tests']],
  },
];
for (const { name, ask, plays, reaches } of CUT_CASES) {
  test(`#1591: a reply that only writes reaches the other agent: ${name}`, async () => {
    const { rt, adapter, t } = room(plays);
    rt.sendMessage(t.id, { text: ask });
    await settle(rt);
    for (const [handle, text] of reaches) assert.ok(heard(adapter, handle, text), `${handle} heard “${text}”: ${turnsOf(adapter)}`);
    assert.ok(!hitLimit(adapter));
  });
}

test('#1591: a turn that acted through one of Postbox’s tools did work, and one that only reacted or read didn’t', () => {
  // Postbox’s own tools show as what they make, not as steps (tool-labels.mjs, QUIET), so the turn keeps a mark.
  const back = { source: 'mention', from: 'alpha', bounce: true };
  const woken = () => ({ asked: { message: { entries: [back] } }, steps: [] });
  const shown = woken();
  noteAnswer(shown, 'update_block', { ok: true });
  assert.equal(endedExchange(shown), false, 'a block it changed is work to report');
  const reacted = woken();
  noteAnswer(reacted, 'react', { ok: true });
  assert.equal(endedExchange(reacted), true, 'a reaction adds nothing to answer');
  const read = woken();
  noteAnswer(read, 'read_conversation', { ok: true });
  assert.equal(endedExchange(read), true, 'nor does reading');
  const refused = woken();
  noteAnswer(refused, 'update_block', { ok: false });
  assert.equal(endedExchange(refused), true, 'nor a call that was refused');
});
