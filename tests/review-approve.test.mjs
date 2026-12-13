// What the person's Approve settles, and Reopen on a comment whose text is gone (designs/review-cases.md, “What needs
// you, and Approve”, rows 3.13 and 3.18 to 3.21, and “Every state against every action”).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, V1 } from './review-rereview-fixture.mjs';

/** A room where the person commented on lines 3, 4 and 5, critic on line 1, and the author addressed all but line 5's. */
async function addressed() {
  const s = setup();
  const submit = (/** @type {any} */ values) => s.rt.act(s.t.id, s.item().id, 'submit', values);
  submit({ verdict: 'request_changes', comments: [3, 4, 5].map((line) => ({ line, text: `Line ${line}?` })) });
  await s.settle();
  assert.equal(s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [{ line: 1, text: 'Plainer.' }] }).ok, true);
  await s.settle();
  s.update({ threads: s.item().block.threads.map((/** @type {any} */ t) => (t.id === 'you-1-3' ? t : { ...t, status: 'resolved' })) });
  await s.settle();
  const statuses = () => Object.fromEntries(s.item().block.threads.map((/** @type {any} */ t) => [t.id, t.status]));
  const critics = s.item().block.threads.find((/** @type {any} */ t) => t.id.startsWith('critic')).id;
  assert.deepEqual(statuses(), { 'you-1-1': 'addressed', 'you-1-2': 'addressed', 'you-1-3': 'open', [critics]: 'addressed' });
  return { ...s, submit, statuses, critics };
}

test('3.19 the person’s Approve resolves their addressed comments, and no open one or anyone else’s; the agent hears which', async () => {
  const s = await addressed();
  s.submit({ verdict: 'approve', comments: [] });
  assert.deepEqual(s.statuses(), { 'you-1-1': 'resolved', 'you-1-2': 'resolved', 'you-1-3': 'open', [s.critics]: 'addressed' });
  await s.settle();
  const event = s.heard.filter((h) => h.handle === 'author' && h.message.event?.values?.verdict === 'approve').at(-1)?.message.event;
  assert.deepEqual(event?.values.resolved, ['you-1-1', 'you-1-2']);
});

test('3.20 an approval with comments: the new ones are open, one they reply in stays addressed, and the rest are resolved', async () => {
  const s = await addressed();
  s.submit({
    verdict: 'approve',
    comments: [
      { line: 1, text: 'One more.' },
      { threadId: 'you-1-1', text: 'Thanks, but see this.' },
    ],
  });
  const now = s.statuses();
  assert.equal(now['you-1-1'], 'addressed');
  assert.equal(now['you-1-2'], 'resolved');
  assert.equal(now['you-1-3'], 'open');
  assert.equal(Object.values(now).filter((x) => x === 'open').length, 2);
  await s.settle();
});

test('another verdict settles nothing', async () => {
  for (const verdict of ['comment', 'request_changes']) {
    const s = await addressed();
    s.submit({ verdict, comments: [{ line: 1, text: 'More.' }] });
    assert.equal(s.statuses()['you-1-1'], 'addressed', verdict);
    await s.settle();
  }
});

test('3.13 the person reopens a resolved comment whose text is gone: it’s open with its old text; an outdated one waits for a reply', async () => {
  const s = await addressed();
  const status = (/** @type {string} */ threadId) => s.rt.act(s.t.id, s.item().id, '@status', { threadId, status: 'open' });
  s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'you-1-1', status: 'resolved' });
  await s.settle();
  s.update({ content: V1.replace('We index first.\n', '').replace('Last line.', 'The end.'), previous: V1 });
  await s.settle();
  assert.deepEqual([s.thread('you-1-1').status, s.thread('you-1-3').status], ['resolved', 'outdated']);
  status('you-1-1');
  assert.equal(s.thread('you-1-1').status, 'open');
  assert.ok(s.thread('you-1-1').outdated, 'with its old text');
  assert.throws(() => status('you-1-3'), /text is gone/);
  await s.settle();
});

test('the author’s old copy never reopens its own settled comment', async () => {
  const s = setup();
  s.update({ threads: [{ id: 'own-1', status: 'open', line: 3, comments: [{ author: '@author', text: 'Unsure here.' }] }] });
  const stale = structuredClone(s.item().block.threads);
  s.update({ threads: stale.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })) });
  assert.equal(s.thread('own-1').status, 'resolved');
  s.update({ title: 'Renamed', threads: stale });
  assert.equal(s.thread('own-1').status, 'resolved', 'sent open, as it was read before');
  s.update({ threads: stale.map((/** @type {any} */ t) => ({ ...t, comments: [...t.comments, { author: '@author', text: 'Still unsure.' }] })) });
  assert.equal(s.thread('own-1').status, 'open', 'and a reply does');
  await s.settle();
});

test('a reviewer reopens its resolved comment whose text is gone, and its outdated one only by a reply', async () => {
  const s = setup();
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', ...args });
  assert.equal(critic({ comments: [3, 5].map((line) => ({ line, text: 'Why?' })) }).ok, true);
  await s.settle();
  const [one, two] = s.item().block.threads.map((/** @type {any} */ t) => t.id);
  assert.equal(critic({ resolve: [one] }).ok, true);
  await s.settle();
  s.update({ content: V1.replace('We index first.\n', '').replace('Last line.', 'The end.'), previous: V1 });
  await s.settle();
  assert.deepEqual([s.thread(one).status, s.thread(two).status], ['resolved', 'outdated']);
  const r = critic({ reopen: [one] });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual([s.thread(one).status, Boolean(s.thread(one).outdated)], ['open', true]);
  assert.match(critic({ reopen: [two] }).message, /is outdated/);
  await s.settle();
});

test('an approval that stands isn’t sent again for a comment addressed since: the person resolves that one', async () => {
  const s = await addressed();
  s.submit({ verdict: 'approve', comments: [] });
  await s.settle();
  s.update({ threads: s.item().block.threads.map((/** @type {any} */ t) => (t.id === 'you-1-3' ? { ...t, status: 'resolved' } : t)) });
  await s.settle();
  assert.equal(s.thread('you-1-3').status, 'addressed');
  assert.throws(() => s.submit({ verdict: 'approve', comments: [] }), /Nothing new to send/);
  s.submit({ verdict: 'approve', comments: [{ line: 1, text: 'More.' }] });
  assert.equal(s.thread('you-1-3').status, 'addressed', 'with words it’s a comment, which resolves nothing');
  await s.settle();
});
