// What the person's Approve settles, and Reopen on a comment whose text is gone (designs/review-cases.md, “What needs
// you, and Approve”, rows 3.13 and 3.18 to 3.21, and “Every state against every action”).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, V1 } from './review-rereview-fixture.mjs';

/** A room where the person commented on lines 3, 4 and 5, critic on line 1, and the author addressed all but line 5's. */
async function addressed() {
  const s = setup();
  /** A send as the page makes it: with each comment of theirs it shows as addressed (settles). */
  const submit = async (/** @type {any} */ values) => {
    const shown = (s.item().block.threads ?? []).filter((/** @type {any} */ t) => t.status === 'addressed' && t.comments[0].author === 'you');
    const settles = shown.map((/** @type {any} */ t) => ({ id: t.id, comments: t.comments.length }));
    return await s.rt.act(s.t.id, s.item().id, 'submit', { settles, ...values });
  };
  await submit({ verdict: 'request_changes', comments: [3, 4, 5].map((line) => ({ line, text: `Line ${line}?` })) });
  await s.settle();
  assert.equal((await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [{ line: 1, text: 'Plainer.' }] })).ok, true);
  await s.settle();
  await s.update({ threads: s.item().block.threads.map((/** @type {any} */ t) => (t.id === 'you-1-3' ? t : { ...t, status: 'resolved' })) });
  await s.settle();
  const statuses = () => Object.fromEntries(s.item().block.threads.map((/** @type {any} */ t) => [t.id, t.status]));
  const critics = s.item().block.threads.find((/** @type {any} */ t) => t.id.startsWith('critic')).id;
  assert.deepEqual(statuses(), { 'you-1-1': 'addressed', 'you-1-2': 'addressed', 'you-1-3': 'open', [critics]: 'addressed' });
  return { ...s, submit, statuses, critics };
}

test('3.19 the person’s Approve resolves their addressed comments, and no open one or anyone else’s; the agent hears which', async () => {
  const s = await addressed();
  await s.submit({ verdict: 'approve', comments: [] });
  assert.deepEqual(s.statuses(), { 'you-1-1': 'resolved', 'you-1-2': 'resolved', 'you-1-3': 'open', [s.critics]: 'addressed' });
  await s.settle();
  const event = s.heard.filter((h) => h.handle === 'author' && h.message.event?.values?.verdict === 'approve').at(-1)?.message.event;
  assert.deepEqual(event?.values.resolved, ['you-1-1', 'you-1-2']);
});

test('3.20 an approval with comments: the new ones are open, one they reply in stays addressed, and the rest are resolved', async () => {
  const s = await addressed();
  await s.submit({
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
    await s.submit({ verdict, comments: [{ line: 1, text: 'More.' }] });
    assert.equal(s.statuses()['you-1-1'], 'addressed', verdict);
    await s.settle();
  }
});

test('3.13 the person reopens a resolved comment whose text is gone: it’s open with its old text; an outdated one waits for a reply', async () => {
  const s = await addressed();
  const status = (/** @type {string} */ threadId) => s.rt.act(s.t.id, s.item().id, '@status', { threadId, status: 'open' });
  await s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'you-1-1', status: 'resolved' });
  await s.settle();
  await s.update({ content: V1.replace('We index first.\n', '').replace('Last line.', 'The end.'), previous: V1 });
  await s.settle();
  assert.deepEqual([s.thread('you-1-1').status, s.thread('you-1-3').status], ['resolved', 'outdated']);
  await status('you-1-1');
  assert.equal(s.thread('you-1-1').status, 'open');
  assert.ok(s.thread('you-1-1').outdated, 'with its old text');
  await assert.rejects(async () => status('you-1-3'), /text is gone/);
  await s.settle();
});

test('3.13, 3.16 a resolved comment on a quote that went and came back is on it again once the person reopens it', async () => {
  const s = setup();
  const quote = { line: 3, col: 1, endLine: 3, endCol: 8, quote: 'We inde' };
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'comment', comments: [{ ...quote, text: 'Who?' }] });
  await s.settle();
  const status = (/** @type {string} */ to) => s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'you-1-1', status: to });
  await status('resolved');
  await s.settle();
  const without = V1.replace('We index first.', 'Indexing is first.');
  await s.update({ content: without, previous: V1 });
  assert.ok(s.thread('you-1-1').outdated);
  await s.update({ content: `One more line.\n${V1}`, previous: without });
  await status('open');
  assert.deepEqual([s.thread('you-1-1').status, s.thread('you-1-1').line, s.thread('you-1-1').outdated], ['open', 4, undefined]);
  await s.settle();
});

test('the author’s old copy never reopens its own settled comment', async () => {
  const s = setup();
  await s.update({ threads: [{ id: 'own-1', status: 'open', line: 3, comments: [{ author: '@author', text: 'Unsure here.' }] }] });
  const stale = structuredClone(s.item().block.threads);
  await s.update({ threads: stale.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })) });
  assert.equal(s.thread('own-1').status, 'resolved');
  // By its status alone nothing opens it, and the reply says what does, so the agent doesn’t think it worked.
  const why = /own-1 stays resolved: only a new comment opens a thread again/;
  assert.match((await s.update({ threads: stale })).message, /^Nothing in plan changed/);
  assert.equal(s.thread('own-1').status, 'resolved', 'sent open, as it was read before');
  assert.match((await s.update({ threads: [{ id: 'own-1', status: 'open' }] })).message, why);
  assert.equal(s.thread('own-1').status, 'resolved', 'or asked for by its status alone');
  assert.doesNotMatch((await s.update({ title: 'Again', threads: s.item().block.threads })).message, why, 'sent as it is');
  await s.update({ threads: stale.map((/** @type {any} */ t) => ({ ...t, comments: [...t.comments, { author: '@author', text: 'Still unsure.' }] })) });
  assert.equal(s.thread('own-1').status, 'open', 'and a reply does');
  await s.settle();
});

test('a reviewer reopens its resolved comment whose text is gone, and its outdated one only by a reply', async () => {
  const s = setup();
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
  assert.equal((await critic({ comments: [3, 5].map((line) => ({ line, text: 'Why?' })) })).ok, true);
  await s.settle();
  const [one, two] = s.item().block.threads.map((/** @type {any} */ t) => t.id);
  assert.equal((await critic({ resolve: [one] })).ok, true);
  await s.settle();
  await s.update({ content: V1.replace('We index first.\n', '').replace('Last line.', 'The end.'), previous: V1 });
  await s.settle();
  assert.deepEqual([s.thread(one).status, s.thread(two).status], ['resolved', 'outdated']);
  const r = await critic({ reopen: [one] });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual([s.thread(one).status, Boolean(s.thread(one).outdated)], ['open', true]);
  assert.match((await critic({ reopen: [two] })).message, /is outdated/);
  await s.settle();
});

test('an approval that stands isn’t sent again for a comment addressed since: the person resolves that one', async () => {
  const s = await addressed();
  await s.submit({ verdict: 'approve', comments: [] });
  await s.settle();
  await s.update({ threads: s.item().block.threads.map((/** @type {any} */ t) => (t.id === 'you-1-3' ? { ...t, status: 'resolved' } : t)) });
  await s.settle();
  assert.equal(s.thread('you-1-3').status, 'addressed');
  await assert.rejects(async () => s.submit({ verdict: 'approve', comments: [] }), /Nothing new to send/);
  await s.submit({ verdict: 'approve', comments: [{ line: 1, text: 'More.' }] });
  assert.equal(s.thread('you-1-3').status, 'addressed', 'with words it’s a comment, which resolves nothing');
  await s.settle();
});

test('3.36 the author’s event names a comment a reviewer’s reply opened again, as one it reopened by name', async () => {
  const s = setup();
  const critic = async (/** @type {any} */ args) => {
    const r = await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
    assert.equal(r.ok, true, r.message);
    return r;
  };
  const heard = () => s.heard.filter((h) => h.handle === 'author' && h.message.event).at(-1)?.message.event.values;
  await critic({ comments: [3, 4, 5].map((line) => ({ line, text: 'Why?' })) });
  await s.settle();
  const [one, two, three] = s.item().block.threads.map((/** @type {any} */ t) => t.id);
  await critic({ resolve: [one, two] });
  await s.settle();
  // A reply in a resolved one opens it; in an open one, or one it settles again in the same review, it doesn’t.
  const r = await critic({ comments: [one, two, three].map((threadId) => ({ threadId, text: 'Not yet.' })), resolve: [two] });
  await s.settle();
  assert.deepEqual(heard().reopened, [one]);
  assert.match(r.message, new RegExp(`reopened ${one}`));
  await critic({ reopen: [two] });
  await s.settle();
  assert.deepEqual(heard().reopened, [two]);
});

for (const how of ['by name', 'by a reply'])
  test(`3.36 a comment a reviewer opened again ${how} stays open through an update the author makes before it has read that, and is told so`, async () => {
    /** @type {(() => void)[]} */
    const gates = [];
    let hold = false;
    const s = setup((handle) => (handle === 'author' && hold ? new Promise((ok) => gates.push(() => ok(undefined))) : undefined));
    const critic = async (/** @type {any} */ args) => {
      const r = await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
      assert.equal(r.ok, true, r.message);
    };
    await critic({ comments: [{ line: 3, text: 'Why?' }] });
    await s.settle();
    const resolve = () => s.update({ threads: s.item().block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })) });
    await resolve();
    await s.settle();
    const { id } = s.item().block.threads[0];
    if (how === 'by a reply') await critic({ resolve: [id] });
    await s.settle();
    // The author works on from the copy it has, as the reviewer opens it again.
    hold = true;
    s.rt.sendMessage(s.t.id, { text: '@author go on' });
    for (let i = 0; i < 200 && !gates.length; i++) await new Promise((ok) => setTimeout(ok, 5));
    const copy = structuredClone(s.item().block.threads);
    const asked = s.rereviews('critic').length;
    await critic(how === 'by name' ? { reopen: [id] } : { comments: [{ threadId: id, text: 'Not yet.' }] });
    for (const status of ['addressed', 'resolved']) {
      const r = await s.update({ title: `From a copy, ${status}`, threads: copy.map((/** @type {any} */ t) => ({ ...t, status })) });
      assert.equal(s.thread(id).status, 'open', status);
      assert.match(r.message, new RegExp(`critic reopened ${id}, which you haven’t read yet, so it stays open`));
    }
    assert.equal(s.rereviews('critic').length, asked, 'and its reviewer isn’t asked again');
    // An update that leaves it open changes nothing there, so there’s nothing to say of it.
    const left = await s.update({ title: 'Left open', threads: s.item().block.threads });
    assert.doesNotMatch(left.message, /reopened/);
    hold = false;
    for (const go of gates) go();
    await s.settle();
    // Once it has read that, resolving it addresses it.
    await resolve();
    assert.equal(s.thread(id).status, 'addressed');
    await s.settle();
  });
