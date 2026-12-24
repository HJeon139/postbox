// #2590 (designs/architecture/stand-in.md, “What it may do, and must never do”): whom the stand-in’s message wakes. The
// agent it’s for and each agent its words name, as the person’s message would; never one the person stopped; past a
// failure only when its agent has replied since, which is dismissed as the stand-in’s and said in its line and record.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { look, MIN, room } from './stand-in-fixture.mjs';

/** The room’s quiet end: @alpha’s reply, its card answered. @param {any} r */
function quietEnd(r) {
  arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
  const it = arrange.post(r.rt, r.t.id, { kind: 'agent', sessionId: r.alpha.id, handle: 'alpha', turnId: 'tu_a', text: 'Done with CSV.' });
  arrange.setSession(r.rt, r.alpha.id, { needs: null, state: 'idle', finishedAt: it.at });
  return it;
}

/** A failed turn of `se`’s, at `at`, that waits on the person. @param {any} r @param {any} se @param {number} at */
function failedAt(r, se, at) {
  const f = arrange.post(r.rt, r.t.id, { kind: 'agent', sessionId: se.id, handle: se.handle, turnId: 'tu_f', text: '', status: 'failed', error: 'boom' });
  arrange.setItem(r.rt, r.t.id, f.id, { at });
  arrange.setSession(r.rt, se.id, { needs: { kind: 'failed', itemId: f.id, text: 'failed' }, needsAt: { itemId: f.id, at }, state: 'failed', finishedAt: at });
  return f;
}

const ran = (/** @type {any} */ r, /** @type {any} */ se) => r.adapter.calls.filter((/** @type {any} */ c) => c.sessionId === se.id).length;
const told = (/** @type {string} */ text) => () => ({ decision: 'message', text, why: 'Work is left.' });

for (const [what, set] of /** @type {[string, (at: number) => object][]} */ ([
  ['the person stopped', (at) => ({ stoppedAt: at - 5 * MIN, finishedAt: at - 10 * MIN })],
  ['retired as a fork', () => ({ retiredFork: true })],
])) {
  test(`an agent ${what} isn’t woken by the stand-in’s words naming it`, async () => {
    const r = room({ answer: told('Go on, and @beta review it.') });
    const it = quietEnd(r);
    arrange.setSession(r.rt, r.beta.id, { needs: null, state: 'idle', finishedAt: it.at - 10 * MIN, ...set(it.at) });
    await look(r.rt, it.at + 61 * MIN);
    assert.equal(r.records()[0].outcome, 'messaged');
    assert.equal(ran(r, r.alpha), 1, 'the agent it’s for ran');
    assert.equal(ran(r, r.beta), 0, `the one ${what} didn’t`);
    assert.equal(r.records()[0].woke, undefined, 'and isn’t recorded as woken');
  });
}

test('a named agent’s failure it hasn’t replied since stays the person’s: not dismissed, and it doesn’t run', async () => {
  const r = room({ answer: told('Go on, and @beta review it.') });
  // The person wrote after @beta’s failure, so it’s theirs (the owner, 24 December 2026), and @alpha’s reply after
  // that is the room’s quiet end.
  const f = failedAt(r, r.beta, Date.now() - 2 * MIN);
  const said = arrange.post(r.rt, r.t.id, { kind: 'user', text: 'Keep going.' });
  arrange.setItem(r.rt, r.t.id, said.id, { at: Date.now() - MIN });
  const it = quietEnd(r);
  await look(r.rt, it.at + 61 * MIN);
  assert.deepEqual([r.records()[0].wait, r.records()[0].outcome], ['end', 'messaged']);
  assert.equal(r.rt.store.pending.item(r.t.id, f.id).dismissed, undefined);
  assert.equal(r.rt.store.pending.session(r.beta.id).needs?.itemId, f.id, 'its failure still waits on the person');
  assert.equal(ran(r, r.beta), 0);
  assert.equal(r.records()[0].dismissed, undefined);
});

test('the agents it woke and the failure it dismissed are in its line and its record, the failure marked as its', async () => {
  const r = room({ answer: told('@beta Your re-review is left.') });
  const f = failedAt(r, r.alpha, Date.now() - 30 * MIN);
  const it = quietEnd(r);
  arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'failed', itemId: f.id, text: 'failed' }, state: 'failed', finishedAt: it.at });
  arrange.setSession(r.rt, r.beta.id, { needs: null, state: 'idle', finishedAt: it.at - 10 * MIN });
  await look(r.rt, it.at + 61 * MIN);
  const [rec] = r.records();
  assert.deepEqual([rec.outcome, rec.woke, rec.dismissed], ['messaged', ['beta'], ['alpha']]);
  assert.equal(r.rt.store.pending.item(r.t.id, f.id).dismissedBy, 'stand-in');
  const [line] = r.lines();
  assert.match(
    line.text,
    /told @alpha: @beta Your re-review is left\. It woke @beta, whom its words name\. It dismissed @alpha’s failed turn, which @alpha has replied since\.$/,
  );
  assert.deepEqual([line.standIn.woke, line.standIn.dismissed], [['beta'], ['alpha']]);
  assert.deepEqual([ran(r, r.alpha), ran(r, r.beta)], [1, 1]);
});

test('a retry Postbox refuses is recorded as refused, with no line of the stand-in’s', async () => {
  const r = room({ answer: told('Try again.') });
  arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
  const f = failedAt(r, r.alpha, Date.now());
  r.rt.turnService.retry = () => {
    throw new Error('Only a failed reply can be retried.');
  };
  await look(r.rt, f.at + 61 * MIN);
  const [rec] = r.records();
  assert.equal(rec.outcome, 'refused');
  assert.match(rec.why, /Only a failed reply can be retried\./);
  assert.equal(r.lines().length, 0);
});

test('a named agent its words can’t wake, held by a failure the person has seen, is said to wait for them, not woken', async () => {
  const r = room({ answer: told('Go on, and @beta review it.') });
  failedAt(r, r.beta, Date.now() - 2 * MIN);
  const said = arrange.post(r.rt, r.t.id, { kind: 'user', text: 'Keep going.' });
  arrange.setItem(r.rt, r.t.id, said.id, { at: Date.now() - MIN });
  const it = quietEnd(r);
  await look(r.rt, it.at + 61 * MIN);
  const [rec] = r.records();
  assert.equal(rec.woke, undefined);
  assert.deepEqual(rec.waiting, [{ handle: 'beta', why: 'its last turn failed, and it waits for the person' }]);
  assert.match(r.lines()[0].text, /Its words wait for @beta: its last turn failed, and it waits for the person\.$/);
  assert.doesNotMatch(r.lines()[0].text, /woke/);
  assert.equal(ran(r, r.beta), 0);
});

test('a named agent in another thread of the conversation is woken, and the agent it’s for, named too, is told once', async () => {
  const r = room({ answer: told('@alpha go on, and @gamma check it.') });
  const it = quietEnd(r);
  const side = { id: 'th_side', projectId: 'p1', title: 'S', kind: 'topic', parentId: r.t.id, members: [], queue: [], hops: 0, createdAt: Date.now() };
  arrange.putThread(r.rt, side);
  const gamma = r.rt.sessions.ensure(side.id, r.c.id);
  await look(r.rt, it.at + 61 * MIN);
  assert.deepEqual(r.records()[0].woke, ['gamma']);
  assert.equal(ran(r, gamma), 1, 'the side thread’s agent ran');
  assert.equal(ran(r, r.alpha), 1, 'the agent it’s for ran once');
  const times = (/** @type {any} */ se) =>
    (JSON.stringify(r.adapter.calls.filter((/** @type {any} */ c) => c.sessionId === se.id)).match(/go on, and @gamma check it/g) ?? []).length;
  assert.equal(times(r.alpha), times(gamma), 'its words reach the agent it’s for once, as they reach the one they name');
});

test('a dismissal Postbox refuses leaves the failure, and the message goes on', async () => {
  const r = room({ answer: told('Finish the JSON export.') });
  const f = failedAt(r, r.alpha, Date.now() - 30 * MIN);
  const it = quietEnd(r);
  arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'failed', itemId: f.id, text: 'failed' }, state: 'failed', finishedAt: it.at });
  const patch = r.rt.threads.patchItem.bind(r.rt.threads);
  r.rt.threads.patchItem = (/** @type {string} */ t, /** @type {string} */ i, /** @type {any} */ p) => {
    if (p?.dismissed === true) throw new Error('refused');
    return patch(t, i, p);
  };
  await look(r.rt, it.at + 61 * MIN);
  const [rec] = r.records();
  assert.deepEqual([rec.outcome, rec.dismissed], ['messaged', undefined]);
  assert.equal(r.rt.store.pending.item(r.t.id, f.id).dismissedBy, undefined);
  assert.doesNotMatch(r.lines()[0].text, /dismissed/);
});
