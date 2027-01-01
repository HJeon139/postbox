// In a room of three agents, one agent’s replies in words to two others, one after the other, each reach their agent
// (round 2 of the review of PR #1724). The player is tests/bounce-loop-fixture.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { room, settle } from './bounce-loop-fixture.mjs';

const work = (text, more = {}) => ({ text, step: true, ...more });
const END = { text: '' };
const replies = (store, t) => store.items(t.id).filter((i) => i.kind === 'agent' && i.text?.trim());
const heard = (adapter, handle, text) => adapter.calls.some((c) => c.handle === handle && c.text.includes(text));
const turnsOf = (adapter) => adapter.calls.map((c) => c.handle).join(' ');

test('#1591: a lead answers two agents’ clarifying questions in words, one after the other, and both hear', async () => {
  const plays = {
    alpha: [{ text: '@beta add the changelog entry. @gamma add the test.' }, { text: 'Under Unreleased.' }, { text: 'In tests/unit.' }, END],
    beta: [{ text: 'Which section does it go under?' }, work('')],
    // gamma is slower, so alpha answers beta first, in a turn of its own.
    gamma: [{ text: 'Which folder do the tests live in?', busyMs: 40 }, work('Added the test in tests/unit.')],
  };
  const { store, rt, adapter, t } = room(plays);
  rt.sendMessage(t.id, { text: '@alpha have beta and gamma finish the release' });
  await settle(rt);
  assert.ok(heard(adapter, 'beta', 'Under Unreleased.'), turnsOf(adapter));
  assert.ok(heard(adapter, 'gamma', 'In tests/unit.'), `gamma heard its answer: ${turnsOf(adapter)}`);
  const said = Object.fromEntries(replies(store, t).map((i) => [i.text, i.wentBack]));
  assert.deepEqual(said['In tests/unit.'], ['gamma']);
  // alpha’s first line for that turn promises what happens: its last reply in words went to beta, not to gamma.
  const third = adapter.calls.filter((c) => c.handle === 'alpha')[2].text;
  assert.match(third, /Your reply posts there and goes back to @gamma\. /);
  assert.doesNotMatch(third, /only wrote/);
});

test('#1591: a reviewer approves two authors’ fixes in words, one after the other, and both hear', async () => {
  const plays = {
    critic: [
      work('@dev1 tabs count as words. @dev2 an empty file prints nothing.'),
      { text: 'Looks good, ship it.' },
      { text: 'That one holds too, ship it.' },
      END,
    ],
    dev1: [work('Fixed the tabs case.'), work('')],
    dev2: [work('Fixed the empty file case.', { busyMs: 40 }), work('Shipped mine.')],
  };
  const { rt, adapter, t } = room(plays);
  rt.sendMessage(t.id, { text: '@critic review both' });
  await settle(rt);
  assert.ok(heard(adapter, 'dev1', 'Looks good, ship it.'), turnsOf(adapter));
  assert.ok(heard(adapter, 'dev2', 'That one holds too, ship it.'), `dev2 heard the approval: ${turnsOf(adapter)}`);
});
