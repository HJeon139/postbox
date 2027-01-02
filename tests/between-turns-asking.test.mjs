// #2146 (designs/architecture/background-processes.md, “Writes between turns”, “What stays refused”): an update_block
// between turns that asks the person again is refused with the message a block that asks is, since a need raised by a
// period no one settles at once could hang over the person. What asks no one again still runs: an outcome, a withdraw,
// a change to what the person never sees, and a review’s threads alone.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEEDS_TURN } from '../server/background-period.mjs';
import { between, call } from './between-turns-room.mjs';
import { until } from './live-process-room.mjs';

const ASKING = {
  choice: { id: 'c', type: 'choice', version: 1, fallback: 'Pick', options: [{ id: 'a', label: 'A' }] },
  form: { id: 'f', type: 'form', version: 1, fallback: 'Fill', fields: [{ id: 'x', label: 'X', kind: 'text' }] },
  confirm: { id: 'k', type: 'confirm', version: 1, fallback: 'Sure?', statement: 'Delete it.', confirmLabel: 'Delete' },
  review: { id: 'r', type: 'review', version: 1, fallback: 'Read', format: 'markdown', content: 'Draft', required: ['you'] },
};

/** What each asking block becomes when it asks something new. */
const AGAIN = {
  choice: { ...ASKING.choice, options: [{ id: 'b', label: 'B' }] },
  form: { ...ASKING.form, fields: [{ id: 'y', label: 'Y', kind: 'text' }] },
  confirm: { ...ASKING.confirm, statement: 'Delete both.' },
  review: { ...ASKING.review, content: 'Second draft' },
};

/** The room between turns, with each asking block shown in it as its last turn would have. */
async function askedBefore() {
  const r = await between();
  const at = { turn: null, se: () => r.rt.session(r.se.id), threadId: () => r.t.id, endSegment: () => {}, tools: {} };
  for (const block of Object.values(ASKING)) {
    const shown = await r.rt.apps.showBlock(r.se.id, at, { block });
    assert.equal(shown.ok, true, shown.message);
  }
  const item = (/** @type {string} */ id) => r.store.items(r.t.id).find((/** @type {any} */ i) => i.kind === 'block' && i.block?.id === id);
  return { ...r, item };
}

test('#2146 an update_block between turns that asks again is refused, and changes nothing', { timeout: 15_000 }, async () => {
  const { rt, se, token, go, item } = await askedBefore();
  for (const [type, block] of Object.entries(AGAIN)) {
    const before = JSON.stringify(item(block.id));
    const r = await call(rt, se.id, 'update_block', { block }, token);
    assert.equal(r.result?.isError, true, `a ${type} asked again is refused: ${r.result?.content[0].text}`);
    assert.equal(r.result.content[0].text, NEEDS_TURN, `a ${type} asked again is refused with the message`);
    assert.equal(JSON.stringify(item(block.id)), before, `the ${type} is as it was`);
  }
  // An answered choice sent again as it is asks again too (keptAnswered).
  rt.threads.patchItem(rt.session(se.id).threadId, item('c').id, {
    answered: true,
    answer: { action: 'choose', values: { selected: ['a'] }, read: true, at: 1 },
  });
  const same = await call(rt, se.id, 'update_block', { block: ASKING.choice }, token);
  assert.equal(same.result?.content[0].text, NEEDS_TURN, 'an answered block sent again as it is asks again');
  go();
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
});

test('#2146 an update_block between turns that asks no one again still runs', { timeout: 15_000 }, async () => {
  const { rt, t, se, token, go, item } = await askedBefore();
  const ok = async (/** @type {string} */ what, /** @type {any} */ block) => {
    const r = await call(rt, se.id, 'update_block', { block }, token);
    assert.equal(r.result?.isError, false, `${what}: ${r.result?.content[0].text}`);
  };
  await ok('a fallback-only change', { ...ASKING.form, fallback: 'Fill it in' });
  assert.equal(item('f').block.fallback, 'Fill it in');
  await ok('threads alone', { id: 'r', threads: [{ id: 'th1', line: 1, comments: [{ text: 'A note on the draft.' }] }] });
  assert.match(JSON.stringify(item('r')), /A note on the draft/, 'the thread is on the review');
  assert.equal(item('r').revision ?? 1, 1, 'which isn’t asked again');
  await ok('a withdraw', { id: 'k', withdraw: 'Not needed after all.' });
  assert.equal(item('k').closed?.by, 'agent');
  rt.threads.patchItem(t.id, item('c').id, { answered: true, answer: { action: 'choose', values: { selected: ['a'] }, read: true, at: 1 } });
  await ok('an outcome', { id: 'c', outcome: 'Picked A; done.' });
  assert.equal(item('c').block.outcome, 'Picked A; done.');
  go();
  await until(() => !rt.running.executionOf(se.id), 'the process exited');
});
