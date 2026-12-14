// Who is asked of an app’s new code under review (#2221, designs/review-state.md, “Settled on the way”, 1): each reviewer
// once for a turn’s versions, for the newest, as that turn ends, however it ends.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import { Store } from '../server/store.mjs';
import { reviewState } from '../shared/review-states.mjs';
import { appRoom, code, REVIEW } from './review-app-fixture.mjs';
import { heldTurns, room } from './review-required-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

test('several updates in one turn ask each reviewer once, for the newest, as that turn ends', async () => {
  const s = await appRoom({ required: ['critic', 'perf'] });
  await s.review('critic', 'approve');
  await s.review('perf', 'approve');
  for (const v of ['v2', 'v3', 'v4']) {
    await s.app({ code: code(v) });
    await s.settle();
  }
  assert.deepEqual([s.rev(), s.asks()], [4, { critic: 1, perf: 1 }], 'nobody reads code its author is still changing');
  await s.end('author');
  assert.deepEqual(s.asks(), { critic: 2, perf: 2 });
  assert.deepEqual(
    s.heard.filter((h) => h.message.event?.revision === 4).map((h) => h.handle),
    ['critic', 'perf'],
  );
  for (const h of ['critic', 'perf']) await s.review(h, 'approve');
  assert.equal(reviewState(s.item()), 'accepted');
  await s.done();
  assert.deepEqual(s.asks(), { critic: 2, perf: 2 }, 'and nothing is left to ask');
});

test('a turn that fails or is stopped still asks for the code it left', async () => {
  for (const how of ['failed', 'stopped']) {
    const s = await appRoom();
    await s.review('critic', 'approve');
    await s.app({ code: code('v2') });
    if (how === 'failed') await s.end('author', new Error('It broke.'));
    else s.rt.stop(s.se('author').id, { by: 'you' });
    await s.settle();
    assert.equal(s.asks().critic, 2, how);
    await s.done();
  }
});

test('a reviewer at work when the code changes: its verdict isn’t taken, and it’s asked again once', async () => {
  const s = await appRoom();
  await s.app({ code: code('v2') });
  const late = await s.tools('critic').review_block({ blockId: 'plan', revision: 1, verdict: 'approve' });
  assert.match(late.message, /author revised plan to revision 2, and you reviewed revision 1/);
  await s.end('critic');
  assert.equal(s.asks().critic, 1, 'the author’s turn still runs');
  await s.app({ code: code('v3') });
  await s.end('author');
  assert.equal(s.asks().critic, 2);
  assert.equal(s.told('no_review').length, 0);
  await s.review('critic', 'approve');
  assert.equal(reviewState(s.item()), 'accepted');
  await s.done();
});

test('the person is asked of the newest too, once a turn, and their answer keeps its receipt', async () => {
  const s = await appRoom({ required: ['you'] });
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] }, 1);
  const before = s.rang.length;
  for (const v of ['v2', 'v3']) await s.app({ code: code(v) });
  assert.deepEqual([s.rev(), s.item().answered, s.item().priorAnswer.verdict], [3, false, 'approve']);
  assert.equal(s.rang.length, before + 1);
  assert.equal(s.need()?.itemId, s.item().id);
  await assert.rejects(async () => s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] }, 1), /This changed while you were answering/);
  await s.done();
});

test('the app’s version and its review’s revision are one line of the log, and a restart before the turn ends asks once', async () => {
  const dir = tempDir('pb-app-review-');
  const store = await new Store(dir).load();
  const s = await appRoom({ required: ['critic'] }, { store });
  await s.review('critic', 'approve');
  await s.app({ code: code('v2') });
  await s.app({ code: code('v3') });
  await s.settle();
  await store.flush();
  await store.close();
  const log = readdirSync(dir).filter((n) => n.startsWith('events'));
  const lines = log.flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n'));
  const version = lines.findIndex((l) => l.includes('"current":2'));
  assert.ok(version >= 0 && lines[version].includes('"revision":2'), 'a kill leaves both or neither');

  const kept = await new Store(dir).load();
  const again = heldTurns(kept);
  settleInterrupted(again.rt);
  again.rt.drainAll();
  await s.settle();
  const asked = again.heard.filter((h) => h.handle === 'critic');
  assert.deepEqual(
    asked.map((h) => [h.message.event?.action, h.message.event?.revision]),
    [['rereview', 3]],
  );
  for (const end of again.open.values()) end();
  await s.settle();
  await kept.flush();
  await kept.close();
});

test('a review that names no one rings the person once, as the turn that changed its app ends', async () => {
  const s = await appRoom({});
  await s.end('author');
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] }, 1);
  await s.settle();
  const before = s.rang.length;
  for (const v of ['v2', 'v3']) await s.app({ code: code(v) });
  assert.equal(s.rang.length, before);
  await s.end('author');
  assert.deepEqual([s.rang.length, s.need()?.itemId], [before + 1, s.item().id]);
  await s.done();
});

test('an ask that waited behind a reviewer’s other turn now waits for the author’s too, and goes once', async () => {
  const s = room({ shown: false });
  for (const who of ['critic', 'author']) s.rt.sendMessage(s.t.id, { text: `@${who} go on` });
  await s.settle();
  s.tools('author').show_app({ id: 'one', title: 'One', code: code('v1'), permissions: [] });
  s.tools('author').show_block({ block: { ...REVIEW, required: ['critic'] } });
  await s.tools('author').update_app({ id: 'one', code: code('v2') });
  await s.end('critic');
  assert.equal(s.asks().critic, 0);
  await s.end('author');
  assert.deepEqual([s.asks().critic, s.heard.at(-1)?.message.event.revision], [1, 2]);
  await s.done();
  assert.equal(s.asks().critic, 1);
});

test('a reviewer it doesn’t require, which said “not yet” to a comment marked handled, is asked as the turn ends', async () => {
  const s = await appRoom({ required: ['perf'] });
  await s.review('critic', 'comment', [{ anchor: 'the app', text: 'It clips.' }]);
  const handled = (/** @type {any[]} */ threads) => threads.map((t) => ({ ...t, status: 'resolved' }));
  s.ok(await s.tools('author').update_block({ block: { ...REVIEW, threads: handled(s.item().block.threads) } }));
  await s.settle();
  await s.review('critic', 'comment', [{ threadId: s.item().block.threads[0].id, text: 'Not yet.' }]);
  const before = s.asks().critic;
  for (const v of ['v2', 'v3']) await s.app({ code: code(v) });
  await s.settle();
  assert.equal(s.asks().critic, before);
  await s.end('author');
  assert.equal(s.asks().critic, before + 1);
  await s.done();
});
