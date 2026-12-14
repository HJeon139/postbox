// New code of an app under review is the review’s next revision at once (#2221, designs/review-state.md, “Settled on the
// way”, 1), so no verdict stands on code that has changed. Whom that asks, and when: review-app-asks.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewState } from '../shared/review-states.mjs';
import { appRoom, code, REVIEW } from './review-app-fixture.mjs';

test('new code of the app is the review’s next revision at once: no verdict stands, and its reviewer is asked', async () => {
  const s = await appRoom();
  await s.review('critic', 'approve');
  assert.equal(reviewState(s.item()), 'accepted');
  const r = await s.app({ code: code('v2') });
  assert.match(r.message, /plan is at revision 2 now\. It waits on critic\./);
  assert.deepEqual([s.rev(), reviewState(s.item())], [2, 'review']);
  await s.end('author');
  assert.equal(s.asks().critic, 2);
  assert.equal(s.heard.at(-1)?.message.event.revision, 2);
  await s.done();
});

test('data, permissions or the same code sent again change nothing', async () => {
  const s = await appRoom();
  await s.review('critic', 'approve');
  await s.app({ code: code('v1') });
  await s.app({ code: code('v1'), permissions: ['net.fetch'] });
  s.ok(await s.tools('author').update_app({ id: 'one' }, { files: [] }));
  assert.equal(s.store.state.apps.one.current, 4);
  assert.deepEqual([s.rev(), reviewState(s.item())], [1, 'accepted']);
  assert.deepEqual(s.kinds().slice(-2), ['review', 'app'], 'the app comes to the newest point, as it did');
  await s.done();
  assert.equal(s.asks().critic, 1);
});

test('a closed review stays closed, and its author’s next update opens it on the new code', async () => {
  const s = await appRoom();
  s.ok(await s.tools('author').update_block({ block: { id: 'plan', withdraw: 'Not needed.' } }));
  await s.app({ code: code('v2') });
  assert.deepEqual([s.rev(), Boolean(s.item().closed)], [1, true]);
  s.ok(await s.tools('author').update_block({ block: REVIEW }));
  assert.deepEqual([s.rev(), s.item().closed], [2, null]);
  await s.done();
});

test('a version that fails the browser’s check is a revision, and so is the one that fixes it, in one ask', async () => {
  const s = await appRoom();
  await s.review('critic', 'approve');
  await s.app({ code: code('v2') });
  s.rt.appCheck('one', { version: 2, problems: [{ code: 'script-error', message: 'x is not defined' }] });
  assert.equal(s.store.state.apps.one.check.status, 'fixing');
  await s.app({ code: code('v3') });
  await s.end('author');
  assert.equal(s.rev(), 3);
  assert.equal(s.asks().critic, 2);
  await s.done();
});

test('every open review of the app is revised, another agent’s too, and each keeps its own author and comments', async () => {
  const s = await appRoom();
  const other = {
    ...REVIEW,
    id: 'theirs',
    required: ['critic'],
    threads: [{ id: 'a', status: 'open', anchor: 'the app', comments: [{ author: '@perf', text: 'Mine.' }] }],
  };
  s.ok(s.tools('perf').show_block({ block: other }));
  s.ok(s.tools('perf').show_block({ block: { ...REVIEW, id: 'text', format: 'markdown', appId: undefined, content: 'No app.' } }));
  const named = (/** @type {string} */ id) => s.store.items(s.t.id).find((/** @type {any} */ i) => i.block?.id === id);
  await s.app({ code: code('v2') });
  assert.deepEqual([s.rev(), named('theirs').revision, named('text').revision ?? 1], [2, 2, 1]);
  assert.equal(named('theirs').handle, 'perf');
  assert.notEqual(named('theirs').turnId, s.item().turnId, 'it’s no block of the author’s turn');
  assert.deepEqual(named('theirs').block.threads[0].comments, [{ author: '@perf', text: 'Mine.' }]);
  await s.done();
});

test('another app’s open review beside it keeps its revision, its verdicts and whom it asked', async () => {
  const s = await appRoom();
  s.ok(s.tools('author').show_app({ id: 'two', title: 'Two', code: code('other'), permissions: [] }));
  s.ok(s.tools('author').show_block({ block: { ...REVIEW, id: 'second', appId: 'two', required: ['critic', 'perf'] } }));
  const second = () => s.store.items(s.t.id).find((/** @type {any} */ i) => i.block?.id === 'second');
  s.ok(await s.tools('perf').review_block({ blockId: 'second', revision: 1, verdict: 'approve' }));
  await s.settle();
  const was = structuredClone(second());
  const asks = () => s.rt.delivery.inbox(s.se('critic').id).filter((/** @type {any} */ e) => e.source === 'rereview' && e.itemId === second().id).length;
  assert.equal(asks(), 1);
  const r = await s.app({ code: code('v2') });
  assert.equal(s.rev(), 2);
  assert.doesNotMatch(r.message, /second/);
  const { revision, reviews, asked, appCode, block } = second();
  assert.deepEqual([revision, reviews, asked, appCode, block], [was.revision, was.reviews, was.asked, was.appCode, was.block]);
  await s.end('author');
  await s.done();
  assert.equal(asks(), 1, 'critic isn’t asked of it again');
});

test('the app and its review stay together at the newest point, with no line for each version', async () => {
  const s = await appRoom();
  for (const v of ['v2', 'v3']) await s.app({ code: code(v) });
  assert.deepEqual(s.kinds(), ['user', 'app', 'review'], 'nothing came after them');
  await s.end('author');
  s.rt.sendMessage(s.t.id, { text: '@author make it blue' });
  await s.settle();
  for (const v of ['v4', 'v5']) await s.app({ code: code(v) });
  assert.deepEqual(s.kinds().slice(-2), ['app', 'review']);
  assert.equal(s.kinds().filter((k) => k === 'moved').length, 2, 'one line where each was');
  await s.done();
});

test('the app in the conversation, its review in a topic: the review is revised where it is', async () => {
  const s = await appRoom();
  const { threadId } = s.rt.startTopic(s.t.id, s.store.items(s.t.id)[0].id);
  const inTopic = { ...s.item(), id: 'it-topic', block: { ...s.item().block, id: 'side' }, asked: {} };
  s.store.emit('item.add', { threadId, item: inTopic });
  await s.app({ code: code('v2') });
  const [side] = s.store.items(threadId).filter((/** @type {any} */ i) => i.block?.id === 'side');
  assert.deepEqual([side.revision, side.asked], [2, { [s.who('critic')]: 'waits' }]);
  await s.done();
});

test('what a reviewer said that its author hasn’t read is kept, and heard', async () => {
  const s = await appRoom();
  await s.tools('critic').review_block({ blockId: 'plan', revision: 1, verdict: 'request_changes', comments: [{ anchor: 'the app', text: 'It clips.' }] });
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'request_changes', comments: [{ anchor: 'the app', text: 'Bluer.' }] }, 1);
  await s.app({ code: code('v2') });
  assert.deepEqual(
    s.item().block.threads.map((/** @type {any} */ t) => [t.status, t.comments[0].text]),
    [
      ['open', 'It clips.'],
      ['open', 'Bluer.'],
    ],
  );
  await s.end('author');
  await s.done();
  assert.deepEqual(
    s.told('review').map((m) => [m.event.revision, m.event.values.verdict]),
    [[1, 'request_changes']],
  );
  assert.match(JSON.stringify(s.heard.filter((h) => h.handle === 'author').map((h) => h.message)), /Bluer/);
});

test('the outcome of the old code goes with its verdicts, and a review of it in another conversation is left alone', async () => {
  const s = await appRoom();
  const far = s.rt.createThread({ projectId: 'p1', title: 'Far', personaIds: [s.se('perf').personaId] });
  const [there] = s.rt.sessions.pendingIn(far.id);
  s.ok(s.rt.toolsFor(there.id).show_block({ block: { ...REVIEW, id: 'far' } }));
  await s.review('critic', 'approve');
  s.ok(await s.tools('author').update_block({ block: { id: 'plan', outcome: 'Shipped v1.' } }));
  const read = /** @type {string[]} */ ([]);
  const { appReviews } = s.store.pending;
  s.store.pending.appReviews = (/** @type {string} */ where) => {
    read.push(where);
    return appReviews(where);
  };
  await s.app({ code: code('v2') });
  assert.ok(read.includes(s.t.id) && !read.includes(far.id), 'no other conversation’s history is looked through');
  assert.deepEqual([s.rev(), s.item().block.outcome], [2, undefined]);
  assert.equal(s.store.items(far.id).find((/** @type {any} */ i) => i.block?.id === 'far').revision, undefined);
  await s.done();
});

test('an answer kept from before its comments were threads keeps them', async () => {
  const s = await appRoom({});
  const answer = {
    action: 'submit',
    values: { verdict: 'request_changes', comments: [{ anchor: 'the app', text: 'Bluer.' }] },
    revision: 1,
    read: true,
    at: 1,
  };
  s.rt.threads.patchItem(s.t.id, s.item().id, { answered: true, answer });
  await s.app({ code: code('v2') });
  assert.deepEqual(
    s.item().block.threads.map((/** @type {any} */ t) => t.comments[0].text),
    ['Bluer.'],
  );
  await s.done();
});
