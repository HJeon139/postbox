// #2215's guards, each held by a test: a reply reopens a resolved thread; a resolve or reopen is refused where it can't
// change anything; the person's unread status is kept only on its own review and never over an outdated thread; the
// sends held behind a live turn are given by the refusal; a turn takes one block's answers together only when they
// are answers; a slash command's turn carries no notice; and the instructions come once a turn.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { REVIEW_THREADS_OPEN } from '../shared/limits.mjs';
import * as arrange from './arrange.mjs';
import { draft, setup } from './review-answer-fixture.mjs';

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** A room whose author is busy with the person's message until release(). */
async function busy() {
  /** @type {() => void} */
  let release = () => {};
  let first = true;
  const s = setup(async () => {
    if (!first) return;
    first = false;
    await new Promise((r) => (release = r));
  });
  s.rt.sendMessage(s.t.id, { text: '@researcher keep going' });
  for (let i = 0; i < 100 && !s.heard.length; i++) await sleep(5);
  return { ...s, release: () => release() };
}

test('#2215 the person’s reply in a resolved thread reopens it', async () => {
  const { rt, t, theirs, item, settle } = setup();
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await settle();
  await rt.act(t.id, item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  await rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ threadId: 'critic-1', text: 'Actually no.' }] }, 1);
  const th = item().block.threads[0];
  assert.equal(th.status, 'open');
  assert.deepEqual(
    th.comments.map((/** @type {any} */ c) => c.text),
    ['Why first?', 'Actually no.'],
  );
});

test('#2215 a resolve or reopen is refused on an outdated thread, a retired author’s review, past the open cap, or off a review', async () => {
  const { rt, t, mine, theirs, item, settle } = setup();
  const status = (/** @type {string} */ id, /** @type {any} */ values) => rt.act(t.id, id, '@status', values);
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await settle();
  assert.equal((await rt.toolsFor(mine.id).update_block({ block: { ...draft, content: '# Plan\n\nLast line.', previous: draft.content } })).ok, true);
  assert.equal(item().block.threads[0].status, 'outdated');
  await assert.rejects(async () => status(item().id, { threadId: 'critic-1', status: 'resolved' }), /text is gone from the draft/);
  // Past the open threads a review holds, a reopen would refuse its agent’s every update.
  const open = Array.from({ length: REVIEW_THREADS_OPEN }, (_v, i) => ({
    id: `critic-${i + 2}`,
    status: 'open',
    line: 1,
    comments: [{ author: '@critic', text: `${i}` }],
  }));
  const done = { id: 'done-1', status: 'resolved', line: 1, comments: [{ author: '@critic', text: 'Done.' }] };
  arrange.setItem(rt, t.id, item().id, { block: { ...item().block, threads: [...open, done] } });
  // A retired author’s review keeps its threads as they are.
  rt.s.sessions[mine.id].retiredFork = { at: Date.now() };
  await assert.rejects(async () => status(item().id, { threadId: 'done-1', status: 'open' }), /session here was retired/);
  assert.equal(item().block.threads.at(-1).status, 'resolved');
  delete rt.s.sessions[mine.id].retiredFork;
  await assert.rejects(async () => status(item().id, { threadId: 'done-1', status: 'open' }), /wasn’t reopened/);
  assert.equal(item().block.threads.at(-1).status, 'resolved');
  // Off a review: a choice has no threads.
  assert.equal(
    rt.toolsFor(mine.id).show_block({ block: { id: 'pick', type: 'choice', version: 1, fallback: 'Pick', options: [{ id: 'a', label: 'A' }] } }).ok,
    true,
  );
  await assert.rejects(async () => status(item('pick').id, { threadId: 'x', status: 'resolved' }), /Only a thread on a review/);
});

test('#2215 the person’s unread status is kept only on its own review, and never over a thread its text left', async () => {
  const { rt, t, mine, theirs, item, settle } = setup();
  assert.equal(rt.toolsFor(mine.id).show_block({ block: { ...draft, id: 'plan2' } }).ok, true);
  for (const blockId of ['plan', 'plan2']) await rt.toolsFor(theirs.id).review_block({ blockId, comments: [{ line: 3, text: 'Why first?' }] });
  await settle();
  await rt.act(t.id, item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  await settle();
  // On the other review, critic-1 is the author’s to keep open.
  const other = item('plan2').block.threads.map((/** @type {any} */ th) => ({
    ...th,
    comments: [...th.comments, { author: '@researcher', text: 'Looking.' }],
  }));
  const r = await rt.toolsFor(mine.id).update_block({ block: { ...draft, id: 'plan2', threads: other } });
  assert.equal(r.ok, true, r.message);
  assert.equal(item('plan2').block.threads[0].status, 'open');
  assert.doesNotMatch(r.message, /The person set/);
  // On its own review, the author resolved critic-1 and the person reopened it, unread: the revision that takes its
  // text makes it outdated, not open.
  const resolved = item().block.threads.map((/** @type {any} */ th) => ({ ...th, status: 'resolved' }));
  assert.equal((await rt.toolsFor(mine.id).update_block({ block: { ...draft, threads: resolved } })).ok, true);
  await settle();
  await rt.act(t.id, item().id, '@status', { threadId: 'critic-1', status: 'open' });
  const own = await rt.toolsFor(mine.id).update_block({ block: { ...draft, content: '# Plan\n\nLast line.', previous: draft.content } });
  assert.equal(own.ok, true, own.message);
  assert.equal(item().block.threads[0].status, 'outdated');
});

test('#2215 the refusal gives the sends held behind the live turn, and the instructions come once', async () => {
  const { rt, t, mine, item, release, settle } = await busy();
  await rt.act(t.id, item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 3, text: 'One.' }] }, 1);
  await rt.act(t.id, item().id, 'submit', { verdict: 'comment', comments: [{ line: 4, text: 'Two.' }] }, 1);
  const taken = rt.delivery.take(mine.id, 'turn_held');
  assert.equal(taken.length, 2, 'one block’s sends, taken together');
  const [a, b] = taken.map((/** @type {any} */ e) => e.message.event);
  const message = { kind: 'event', event: b, earlier: [a], blockItemId: item().id };
  rt.running.turnOf(mine.id).pending.push({ message });
  const r = await rt.toolsFor(mine.id).update_block({ block: { ...draft, content: `${draft.content}\nMore.`, previous: draft.content } });
  assert.equal(r.ok, false);
  assert.match(r.message, /One\./);
  assert.match(r.message, /Two\./);
  assert.equal(formatMessage(message).match(/Each comment is on the block now/g)?.length, 1, 'what to do next, once');
  release();
  await settle();
});

for (const [lead, queue] of /** @type {[string, (s: any) => void][]} */ ([
  ['another agent’s review', (s) => s.rt.toolsFor(s.theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] })],
  [
    'an answer that is a notice',
    (s) =>
      s.rt.delivery.send({
        sessionId: s.mine.id,
        threadId: s.t.id,
        source: 'answer',
        itemId: s.item().id,
        from: 'you',
        message: { kind: 'notice', text: 'Noted.' },
      }),
  ],
]))
  test(`#2215 a turn led by ${lead} doesn’t take the person’s send on the same block with it`, async () => {
    const s = await busy();
    queue(s);
    await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'comment', comments: [{ line: 4, text: 'Mine.' }] }, 1);
    assert.equal(s.rt.delivery.take(s.mine.id, 'turn_lead').length, 1, 'the lead alone');
    assert.equal(s.rt.delivery.waiting(s.mine.id).length, 1, 'the send waits for a turn of its own');
    s.release();
    await s.settle();
  });

test('#2215 a slash command’s turn carries no notice: the resolve waits for the next turn', async () => {
  const { rt, t, mine, theirs, item, heard, settle } = setup();
  await rt.toolsFor(theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await settle();
  await rt.act(t.id, item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  const before = heard.length;
  await rt.delivery.send({
    sessionId: mine.id,
    threadId: t.id,
    source: 'person',
    from: 'you',
    text: '/compact',
    message: { kind: 'user', text: '/compact', slash: true },
  });
  await settle();
  const turn = heard.slice(before).find((h) => h.handle === 'researcher');
  assert.ok(turn, 'the command ran');
  assert.doesNotMatch(formatMessage(turn.message), /The person resolved/);
  assert.equal(rt.delivery.waiting(mine.id).length, 1, 'the notice still waits');
});
