// When a review needs the person (#2221, designs/review-state.md, “The person’s need” and “Several people”): rows 3a.1,
// 3a.2, 3a.11 to 3a.13b, 3a.16, 3a.28, 3a.36b, 3a.36d, 3a.37 and 3a.38 of its cases.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withQuota, withTransient } from '../server/harness-failure.mjs';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import { dueNow, owes, reviewState, waitsOn, waitsOnPerson } from '../shared/review-states.mjs';
import { headerOf } from '../shared/thread-header.mjs';
import * as arrange from './arrange.mjs';
import { room, WHY } from './review-required-fixture.mjs';
import { heldStore } from './stop-reply-fixture.mjs';

/** Whether the review is in “1 open review”. @param {any} s */
const openReview = (s) =>
  headerOf({ items: { [s.t.id]: s.store.pending.items(s.t.id) }, threads: { [s.t.id]: s.t } }, s.t.id).asks.some(
    (/** @type {any} */ a) => a.id === s.item().id,
  );
const RING = '@author needs you: plan.md';

/** A review both agents approved, so it’s the person’s turn, with no turn of the author’s running. */
async function theirs() {
  const s = room({ required: ['critic', 'perf', 'you'] });
  await s.settle();
  await s.review('critic', 'approve');
  await s.review('perf', 'approve');
  await s.done();
  assert.deepEqual([s.need()?.kind, s.need()?.itemId, s.se('author').state], ['review', s.item().id, 'needs']);
  return s;
}

test('3a.1 a review with no list rings in its turn, goes quiet once the person moves on, and still waits on them', async () => {
  const s = room({ shown: false });
  s.rt.sendMessage(s.t.id, { text: '@author show me the plan' });
  await s.settle();
  assert.equal(s.show().ok, true);
  assert.deepEqual([s.need()?.kind, openReview(s)], ['block', true]);
  await s.end('author');
  assert.deepEqual([s.need()?.kind, s.rang], ['block', [RING]]);
  s.rt.sendMessage(s.t.id, { text: '@author now the tests' });
  await s.settle();
  await s.done();
  assert.deepEqual([s.need(), openReview(s), waitsOn(s.item())], [null, true, 'person']);
  await s.you('approve');
  assert.equal(openReview(s), false);
  await s.done();
});

test('3a.11 once every agent approved it needs the person, with one notice, though the author’s turn ended long ago or runs', async () => {
  const s = await theirs();
  assert.deepEqual([s.rang, openReview(s)], [[RING], true]);

  const running = room({ required: ['critic', 'you'] });
  await running.settle();
  running.rt.sendMessage(running.t.id, { text: '@author go on' });
  await running.settle();
  await running.review('critic', 'approve');
  assert.deepEqual([running.need()?.kind, running.se('author').state !== 'needs'], ['review', true], 'its turn runs on');
  await running.done();
  assert.deepEqual([running.need()?.kind, running.rang], ['review', [RING]], 'and its end rings no second time');
});

test('3a.12 the person writes something else, or the author fails out of quota: it still needs them', async () => {
  const s = await theirs();
  s.rt.sendMessage(s.t.id, { text: '@author now the tests' });
  await s.settle();
  assert.equal(s.need()?.kind, 'review');
  await s.end('author', withQuota(new Error('Out of quota.'), { until: Date.now() + 1e7 }));
  assert.deepEqual([s.need()?.kind, s.rang], ['review', [RING]]);
  assert.ok(s.se('author').quota);
});

test('3a.12 a need of the last turn hides it, and it’s back once the person moves on', async () => {
  const s = await theirs();
  s.rt.sendMessage(s.t.id, { text: '@author ask me' });
  await s.settle();
  const asks = s
    .tools('author')
    .show_block({ block: { id: 'ok', type: 'confirm', version: 1, title: 'Sure?', fallback: 'Sure?', statement: 'Go on?', confirmLabel: 'Go on' } });
  assert.equal(asks.ok, true, asks.message);
  await s.end('author');
  assert.equal(s.need()?.kind, 'block');
  s.rt.sendMessage(s.t.id, { text: '@author never mind' });
  await s.settle();
  assert.equal(s.need()?.kind, 'review');
  await s.done();
});

for (const [what, go] of /** @type {[string, (s: any) => any][]} */ ([
  ['they answer', (s) => s.you('approve')],
  ['its author revises it', (s) => s.revise()],
  ['its author withdraws it', (s) => s.tools('author').update_block({ block: { id: 'plan', withdraw: 'Stale.' } })],
  ['they dismiss it', (s) => s.rt.act(s.t.id, s.item().id, 'dismiss', {})],
]))
  test(`3a.13 it needs them no more once ${what}`, async () => {
    const s = await theirs();
    await go(s);
    assert.deepEqual([s.need(), openReview(s)], [null, false]);
    await s.done();
  });

test('3a.13a a reviewer that approved asks for changes on the person’s turn: it’s rejected, and doesn’t need them', async () => {
  const s = await theirs();
  await s.review('critic', 'request_changes', WHY);
  assert.deepEqual([reviewState(s.item()), s.need(), waitsOn(s.item())], ['rejected', null, 'author']);
  await s.done();
});

test('3a.13b a need that comes or goes while its author waits to try again leaves the retry, and nothing else rings', async () => {
  /** @type {(() => void)[]} */
  const fires = [];
  const s = room({ required: ['critic', 'you'], config: { retryAfter: (/** @type {any} */ _w, /** @type {() => void} */ fire) => fires.push(fire) } });
  await s.settle();
  s.rt.sendMessage(s.t.id, { text: '@author go on' });
  await s.settle();
  await s.end('author', withTransient(new Error('Overloaded.'), 529));
  await s.review('critic', 'approve');
  assert.deepEqual([s.need()?.kind, s.se('author').state, Boolean(s.se('author').autoRetry)], ['review', 'failed', true]);
  await s.review('critic', 'request_changes', WHY);
  assert.deepEqual([s.need(), s.se('author').state, Boolean(s.se('author').autoRetry), s.rang], [null, 'failed', true, [RING]]);
  fires[0]();
  await s.settle();
  assert.notEqual(s.se('author').state, 'failed');
  await s.done();
});

test('3a.16 the author answers every comment of the person’s with the text as it was: it still waits on the author, with a list and with none (#2573)', async () => {
  for (const required of [['you'], undefined]) {
    const s = room({ required });
    await s.you('request_changes', WHY);
    await s.settle();
    const rung = s.rang.length;
    const r = await s.address();
    assert.deepEqual([waitsOn(s.item()), reviewState(s.item()), s.need()], ['author', 'rejected', null]);
    assert.match(
      r.message,
      /it’s rejected, and waits on you: the person asked for changes\. Only a change to the text asks the person again.*with a choice or confirm block/,
    );
    await s.done();
    assert.equal(s.rang.length, rung, 'nothing rings');
    await s.revise();
    assert.deepEqual([waitsOn(s.item()), reviewState(s.item())], ['person', 'review'], 'a revision asks them again');
    await s.done();
    if (required) assert.deepEqual([s.need()?.kind, s.rang.slice(rung)], ['review', [RING]]);
  }
});

test('#2573 a room an older Postbox left needing the person on an answered request for changes is quiet once it starts', async () => {
  const s = room({ required: ['you'] });
  await s.you('request_changes', WHY);
  await s.address();
  await s.done();
  // What a Postbox from before #2573 left: the person’s answered request as their turn.
  const need = { kind: 'review', itemId: s.item().id, threadId: s.t.id, text: 'plan.md' };
  arrange.setSession(s.rt, s.se('author').id, { needs: need, state: 'needs' });
  settleInterrupted(s.rt);
  assert.deepEqual([s.need(), s.se('author').state], [null, 'idle']);
});

test('#2573 with the critic’s request for changes standing too, the reply gives the way back to each', async () => {
  const s = room({ required: ['critic', 'you'] });
  await s.settle();
  await s.review('critic', 'request_changes', [{ line: 4, text: 'For how long?' }]);
  await s.you('request_changes', WHY);
  await s.done();
  const r = await s.address();
  assert.match(r.message, /Only a change to the text asks the person again.*To hand it back to critic, answer each of their comments/);
  assert.deepEqual([dueNow(s.item()), s.need()], [[s.who('critic')], null], 'answers ask the critic, not the person');
  await s.done();
});

test('#2573 the way back the reply names, a confirm block, needs the person while the request waits on the author', async () => {
  const s = room({ required: ['you'] });
  await s.you('request_changes', WHY);
  await s.address();
  const block = { id: 'why', type: 'confirm', version: 1, fallback: 'Keep it?', statement: 'Indexing first is what makes the cache fill. Keep it?' };
  const r = await s.tools('author').show_block({ block: { ...block, confirmLabel: 'Keep it', cancelLabel: 'Change it' } });
  assert.equal(r.ok, true, r.message);
  await s.done();
  const asked = s.store.pending.item(s.t.id, s.need()?.itemId);
  assert.deepEqual([waitsOn(s.item()), s.need()?.kind, asked?.block.id], ['author', 'block', 'why']);
});

test('3a.36b, 3a.36d a request for changes is its own person’s to clear, and answers in their comments ask neither of them', async () => {
  const s = room({ required: ['you'] });
  await s.you('request_changes', WHY, { person: 'robin' });
  await s.you('request_changes', [{ line: 4, text: 'For how long?' }], { person: 'sam' });
  await s.done();
  await s.address();
  assert.deepEqual([waitsOn(s.item()), s.need()], ['author', null]);
  await s.you('approve', [], { person: 'sam' });
  assert.deepEqual([reviewState(s.item()), waitsOn(s.item()), s.need()], ['rejected', 'author', null]);
  assert.deepEqual(
    s.item().block.threads.map((/** @type {any} */ t) => [t.id, t.status]),
    [
      ['you-1-1', 'addressed'],
      ['you-1-2', 'resolved'],
    ],
    'and the other’s comments stay as they are',
  );
  await s.you('approve', [], { person: 'robin' });
  assert.deepEqual([reviewState(s.item()), s.need()], ['accepted', null]);
  await s.done();
});

test('3a.37 written behind a held commit, whom it asks and needs is the same as once it lands', async () => {
  const h = await heldStore();
  const s = room({ required: ['critic', 'perf', 'you'], store: h.store });
  await h.store.flush();
  await s.settle();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  assert.equal((await s.review('critic', 'approve')).ok, true);
  assert.equal((await s.review('perf', 'request_changes', WHY)).ok, true);
  assert.equal(s.need(), null);
  await s.address();
  const { asked } = s.item();
  assert.deepEqual(asked, { [s.who('perf')]: 'waits' });
  await s.update({ title: 'b.md' });
  assert.deepEqual(s.item().asked, asked, 'an ask held behind it isn’t made twice');
  assert.equal((await s.review('perf', 'approve')).ok, true);
  assert.equal(s.need()?.kind, 'review');
  assert.equal(h.store.items(s.t.id).find((/** @type {any} */ i) => i.block?.id === 'plan').reviews, undefined, 'none of it landed yet');
  h.release();
  await commit;
  await h.store.flush();
  await s.settle();
  assert.deepEqual([s.need()?.kind, s.rang.length], ['review', 1]);
  await s.revise();
  assert.equal(s.need(), null);
  await s.done();
  await h.store.flush();
  await h.store.close();
});

test('3a.37 an ask that came to nothing behind a held commit is marked and told once', async () => {
  const h = await heldStore();
  const s = room({ required: ['critic'], store: h.store });
  await h.store.flush();
  await s.settle();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  s.rt.stop(s.se('critic').id, { by: 'you' });
  await s.settle();
  h.release();
  await commit;
  await h.store.flush();
  await s.settle();
  assert.equal(s.item().asked[s.who('critic')], 'unanswered');
  assert.equal((s.se('author').context ?? []).filter((/** @type {string} */ x) => /before it reviewed plan/.test(x)).length, 1);
  await s.done();
  await h.store.flush();
  await h.store.close();
});

test('3a.38 a review from before this asks nobody and rings nothing; answered ones from before #1143 are read as the person’s', async () => {
  const s = room();
  const old = (/** @type {any} */ patch) => s.rt.threads.patchItem(s.t.id, s.item().id, { asked: undefined, ...patch });
  await s.done();
  s.rt.threads.patchItem(s.t.id, s.item().id, { turnId: null });
  await s.rt.sessions.update(s.se('author').id, { needs: null, state: 'idle' });
  old({ reviews: [{ handle: 'critic', personaId: s.who('critic'), verdict: 'approve', revision: 1, threads: [], at: 1 }] });
  await s.update({ title: 'b.md' });
  await s.settle();
  assert.deepEqual([s.asks(), s.need(), waitsOnPerson(s.item())], [{ critic: 0, perf: 0 }, null, true]);
  // Answered, with the verdict only in the answer.
  old({ answered: true, answer: { action: 'submit', values: { verdict: 'approve', comments: [] }, revision: 1, at: 1, read: true }, reviews: [] });
  assert.deepEqual([reviewState(s.item()), waitsOnPerson(s.item())], ['accepted', false]);
  // One that gains a list asks those on it, whatever they said before, if it’s their turn.
  old({ answered: false, answer: null, reviews: [] });
  await s.update({ required: ['perf'] });
  await s.settle();
  assert.deepEqual(s.asks(), { critic: 0, perf: 1 });
  await s.done();
});

test('3a.14 an ask is spent once its reviewer owes no word on this revision, though it’s the reviewer’s turn', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('perf', 'approve');
  await s.review('critic', 'request_changes', WHY);
  await s.done();
  await s.revise();
  // The change cleared perf’s approval, and it’s asked once critic approves, not before.
  assert.deepEqual([owes(s.item(), s.who('critic')), owes(s.item(), s.who('perf'))], [true, false]);
  await s.done();
});
