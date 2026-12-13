// How the UAT’s tester answers a review: what it’s told it can do (tools/uat/tester.mjs), and how the driver does it on the
// page, as a person does (tools/uat/driver-review.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { review } from '../tools/uat/driver-review.mjs';
import { parseScenario } from '../tools/uat/scenario.mjs';
import { SCHEMA, systemPrompt } from '../tools/uat/tester.mjs';

test('the tester can answer a review, and is told to clear what waits on it before moving on', () => {
  const action = SCHEMA.properties.action.properties;
  assert.ok(action.type.enum.includes('review'));
  assert.deepEqual(action.verdict.enum, ['approve', 'request_changes', 'comment']);
  assert.deepEqual(action.comments.items.required, ['text'], 'each with a line or a thread');
  // And open a persona’s settings, and its permissions panel, which the mixed-room run couldn’t reach.
  assert.ok(action.type.enum.includes('settings'));
  assert.ok(action.type.enum.includes('send_then_stop'));
  assert.equal(action.permissions.type, 'boolean');
  const prompt = systemPrompt({ scenario: parseScenario('# T\n- persona: someone\n\n## Phase 1: x\n\ny\n'), issues: [] });
  assert.match(prompt, /review \{item, verdict, comments\}/);
  assert.match(prompt, /request changes, with at least one comment on a line/);
  assert.match(prompt, /Answer them before you move to the next phase or finish/);
  assert.match(prompt, /settings \{target, permissions\?\}/);
  assert.match(prompt, /send_then_stop \{text, seconds\?\}/);
});

/** The review step’s helpers, noting what it pressed and typed, with the name each control was found by. */
function hands({ older = false, closed = '', off = '' } = {}) {
  const did = [];
  return {
    did,
    d: {
      // An older revision has its way back, and no verdict.
      ev: async (expr) => {
        if (expr.includes('aria-disabled')) return off;
        // A closed thread is its line alone: no Reply by its name, and an id to find it by once it’s open.
        if (expr.includes('button[data-reply]')) return !closed;
        if (expr.includes('button.rv-one')) return expr.includes('aria-expanded') || (expr.includes(closed) ? 'critic-1' : undefined);
        return expr.includes('revision-back') ? older : !(older && expr.includes('Verdict'));
      },
      byText: (_scope, sel, text) => `${sel} ${text}`,
      clickAt: async (_at, what) => did.push(`press ${what}`),
      typeInto: async (at, text) => did.push(`type “${text}” in ${at.includes('textarea[data-new-comment]') ? 'the open box' : at}`),
    },
  };
}

test('a reply goes in the thread it names, with no line and no change of view', async () => {
  const { d, did } = hands();
  await review(d, 'it_a', { comments: [{ thread: 'critic’s thread on line 12', text: 'I disagree.' }] });
  assert.deepEqual(did, [
    'press Reply in “critic’s thread on line 12”',
    'type “I disagree.” in the open box',
    'press “Add draft reply”',
    'press the verdict “Comment”',
    'press “Submit review”',
  ]);
});

test('a verdict that stands already is said to change nothing, rather than pressed', async () => {
  const { d, did } = hands({ off: 'You approved revision 2' });
  await assert.rejects(review(d, 'it_a', { verdict: 'approve' }), /Submit review is off: You approved revision 2\./);
  assert.ok(!did.includes('press “Submit review”'));
});

test('a thread named by its button’s whole name is the same thread, and a line comment beside it still opens Lines', async () => {
  const { d, did } = hands();
  const comments = [
    { thread: 'Resolve critic’s thread on line 12', text: 'Not yet.' },
    { line: 'line 3', text: 'Why three?' },
  ];
  await review(d, 'it_a', { verdict: 'request_changes', comments });
  assert.deepEqual(did.slice(0, 4), [
    'press “Lines”',
    'press Reply in “critic’s thread on line 12”',
    'type “Not yet.” in the open box',
    'press “Add draft reply”',
  ]);
  assert.ok(did.includes('press line 3’s comment button'));
});

test('a closed thread is opened by its line first, named as its line shows it or as its buttons do', async () => {
  for (const thread of ['critic’s thread on line 12', 'critic on line 12', 'Reply in critic’s thread on line 12']) {
    const { d, did } = hands({ closed: 'critic on line 12' });
    await review(d, 'it_a', { comments: [{ thread, text: 'I disagree.' }] });
    assert.deepEqual(
      did.slice(0, 3).map((x) => x.replace(/“.*on line 12”/, '“it”')),
      ['press the line of “it”', 'press Reply in “it”', 'type “I disagree.” in the open box'],
      thread,
    );
  }
  const { d, did } = hands({ closed: 'critic on line 12' });
  await assert.rejects(review(d, 'it_a', { comments: [{ thread: 'critic’s thread on line 9', text: 'x' }] }), /find a thread “critic’s thread on line 9”/);
  assert.deepEqual(did, []);
});

test('on an older revision a reply still goes, and a line comment says to go back first', async () => {
  const replying = hands({ older: true });
  await review(replying.d, 'it_a', { comments: [{ thread: 'critic’s thread on line 5 of revision 1', text: 'Not settled.' }] });
  assert.equal(replying.did.at(-1), 'press “Submit review”');
  const { d, did } = hands({ older: true });
  await assert.rejects(review(d, 'it_a', { comments: [{ line: '3', text: 'Why?' }] }), /older revision.*go back/);
  assert.deepEqual(did, []);
});
