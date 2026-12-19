// #2216: a reviewer hears when its threads are addressed, and re-reviews. The author’s resolve of a thread someone else
// started makes it addressed; its starter settles it, at its re-review, or the person does. A revision over a reviewer’s
// threads makes a Re-review entry for it, which one turn takes however many wait; a revision that touches none of its
// threads, or an author turn that doesn’t revise, wakes no one. Every review keeps its wake, approvals included
// (designs/review-experience.md, “Re-review”, decisions 1, 8 and 10).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { base, setup, sleep, V1 } from './review-rereview-fixture.mjs';

test('#2216 the author’s resolve of a reviewer’s thread makes it addressed; its own thread resolves', async () => {
  const s = setup();
  await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] });
  await s.settle();
  const own = { id: 'own-1', status: 'open', line: 4, comments: [{ author: '@author', text: 'Mine.' }] };
  await s.update({ threads: [...s.item().block.threads, own] });
  await s.update({ threads: s.item().block.threads.map((th) => ({ ...th, status: 'resolved' })) });
  assert.equal(s.thread('critic-1').status, 'addressed');
  assert.equal(s.thread('own-1').status, 'resolved');
  await s.settle();
  // Addressing a reviewer’s thread asks it to re-review, with or without a revision (the owner’s report: the author
  // resolved reviewers’ comments without their being asked again).
  assert.equal(s.rereviews('critic').length, 1, 'addressing without revising wakes its reviewer');
  assert.match(formatMessage(s.rereviews('critic')[0].message), /revised your review of “plan” to revision 1|addressed/);
});

test('#2216 a revision over a reviewer’s threads makes one re-review for it; one that touches none makes none', async () => {
  const s = setup();
  await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] });
  await s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', verdict: 'comment', comments: [{ line: 5, text: 'Fine.' }] });
  await s.settle();
  // Line 3 changes, and critic’s thread is addressed; perf’s line 5 stays as it was.
  const v2 = V1.replace('We index first.', 'We index first, since the queue waits on it.');
  await s.update({ content: v2, previous: V1, threads: s.item().block.threads.map((th) => (th.id === 'critic-1' ? { ...th, status: 'resolved' } : th)) });
  await s.settle();
  assert.equal(s.rereviews('critic').length, 1);
  assert.equal(s.rereviews('perf').length, 0, 'perf’s thread is untouched');
  assert.equal(s.heard.filter((h) => h.message.event?.action === 'rereview' && h.handle === 'author').length, 0);
  const said = formatMessage(s.rereviews('critic')[0].message);
  assert.match(said, /@author revised your review of “plan” to revision 2/);
  // The line itself changed, so the thread is outdated: it’s listed with the text it was on, not left out.
  assert.equal(s.thread('critic-1').status, 'outdated');
  assert.match(
    said,
    /Your threads that wait:\n- line 3 of revision 1 \(outdated, thread critic-1\): @critic: Why first\?\nIt was on:\n> # Plan\n> \n> We index first\./,
  );
  assert.match(said, /a comment with threadId replies in one, and reopens an outdated or resolved one/);
  assert.doesNotMatch(said, /None of your threads/);
});

test('#2216 one turn takes a reviewer’s re-reviews however many revisions wait, and reads the newest', async () => {
  /** @type {() => void} */
  let release = () => {};
  let hold = true;
  const s = setup(async (handle, m) => {
    if (handle === 'critic' && hold && m.kind !== 'event') await new Promise((r) => (release = r));
  });
  await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] });
  // critic is busy with the person’s message while three revisions land over its thread.
  s.rt.sendMessage(s.t.id, { text: '@critic look at the rest too' });
  for (let i = 0; i < 100 && !s.heard.some((h) => h.handle === 'critic'); i++) await sleep(5);
  let content = V1;
  for (const n of [2, 3, 4]) {
    const next = content.replace(/We index first[^\n]*/, `We index first (revision ${n}).`);
    await s.update({ content: next, previous: content });
    content = next;
  }
  hold = false;
  release();
  await s.settle();
  for (let i = 0; i < 100 && !s.rereviews('critic').length; i++) await sleep(5);
  assert.equal(s.rereviews('critic').length, 1, 'one turn for all three');
  assert.match(formatMessage(s.rereviews('critic')[0].message), /to revision 4/);
});

test('#2216 a reviewer’s approve settles its addressed threads, and still wakes the author; resolve and reopen name threads', async () => {
  const s = setup();
  await s.rt.toolsFor(s.critic.id).review_block({
    blockId: 'plan',
    verdict: 'request_changes',
    comments: [
      { line: 3, text: 'Why first?' },
      { line: 4, text: 'Cache what?' },
    ],
  });
  await s.settle();
  await s.update({ threads: s.item().block.threads.map((th) => ({ ...th, status: 'resolved' })) });
  assert.deepEqual(
    s.item().block.threads.map((th) => th.status),
    ['addressed', 'addressed'],
  );
  const reopened = await s.rt
    .toolsFor(s.critic.id)
    .review_block({ blockId: 'plan', verdict: 'request_changes', reopen: ['critic-2'], comments: [{ threadId: 'critic-2', text: 'Not yet.' }] });
  assert.equal(reopened.ok, true, reopened.message);
  assert.equal(s.thread('critic-2').status, 'open');
  assert.equal(s.thread('critic-1').status, 'addressed', 'a re-review settles only what it names, or approves');
  await s.settle();
  const before = s.heard.filter((h) => h.handle === 'author' && h.message.event?.action === 'review').length;
  const approved = await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'approve' });
  assert.equal(approved.ok, true, approved.message);
  assert.equal(s.thread('critic-1').status, 'resolved', 'approve settles its addressed threads');
  assert.equal(s.thread('critic-2').status, 'open', 'an open one stays open');
  await s.settle();
  assert.equal(s.heard.filter((h) => h.handle === 'author' && h.message.event?.action === 'review').length, before + 1, 'the approval wakes the author');
  // Only its own threads.
  await s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', comments: [{ line: 5, text: 'Fine.' }] });
  const theirs = await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', resolve: ['perf-3'] });
  assert.equal(theirs.ok, false);
  assert.match(theirs.message, /perf-3 isn’t a thread you started/);
  assert.equal(s.thread('perf-3').status, 'open');
});

test('#2216 the person settles any addressed thread', async () => {
  const s = setup();
  await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await s.settle();
  await s.update({ threads: s.item().block.threads.map((th) => ({ ...th, status: 'resolved' })) });
  assert.equal(s.thread('critic-1').status, 'addressed');
  await s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  assert.equal(s.thread('critic-1').status, 'resolved');
});

test('#2216 a reviewer’s re-review turn leaves the person’s unread answer to the author unread', async () => {
  /** @type {Record<string, () => void>} */
  const release = {};
  const s = setup(async (handle, m) => {
    if (m.kind !== 'event' && !release[handle]) await new Promise((r) => (release[handle] = r));
  });
  await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await s.settle();
  // Both are busy: critic’s re-review and the person’s answer to revision 2 wait.
  s.rt.sendMessage(s.t.id, { text: '@author @critic keep going' });
  for (let i = 0; i < 100 && !(release.author && release.critic); i++) await sleep(5);
  await s.update({ content: V1.replace('We index first.', 'We index first, now.'), previous: V1 });
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'request_changes', comments: [{ line: 4, text: 'Cut it.' }] }, 2);
  release.critic();
  for (let i = 0; i < 100 && !s.rereviews('critic').length; i++) await sleep(5);
  await sleep(20);
  assert.equal(s.rereviews('critic').length, 1);
  assert.equal(s.item().answer.read, false, 'the author hasn’t read it');
  const r = await s.rt.toolsFor(s.author.id).update_block({ block: { ...base, content: V1, threads: s.item().block.threads } });
  assert.equal(r.ok, false, 'so an update over it is refused (#123)');
  release.author();
  await s.settle();
});

test('#2216 an author turn that only replies, without revising or addressing, wakes no reviewer', async () => {
  const s = setup();
  await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await s.settle();
  await s.update({ threads: s.item().block.threads.map((th) => ({ ...th, comments: [...th.comments, { author: '@author', text: 'Looking.' }] })) });
  await s.settle();
  assert.equal(s.thread('critic-1').status, 'open');
  assert.equal(s.rereviews('critic').length, 0);
});

test('#2216 a reviewer that answers “not yet” in its addressed thread, with no reopen, is asked again once the author answers there or revises', async () => {
  for (const next of ['adds a section', 'replies', 'sends it resolved, then replies', 'renames it, then replies']) {
    const s = setup();
    const review = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', ...args });
    await review({ verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] });
    await s.settle();
    const resolved = () => s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, status: 'resolved' }));
    await s.update({ threads: resolved() });
    await s.settle();
    assert.equal(s.rereviews('critic').length, 1);
    assert.equal((await review({ verdict: 'request_changes', comments: [{ threadId: 'critic-1', text: 'Still not said.' }] })).ok, true);
    await s.settle();
    assert.equal(s.thread('critic-1').status, 'addressed', 'a reply leaves it addressed');
    const { content } = s.item().block;
    // With nothing said there, it isn’t an answer.
    if (next.startsWith('sends it resolved')) await s.update({ threads: resolved() });
    if (next === 'adds a section') await s.update({ content: `${content}\n\nWhy first: it is cheap.`, previous: content, threads: resolved() });
    if (next.startsWith('renames it')) await s.update({ title: 'plan-2.md', threads: resolved() });
    await s.settle();
    if (next !== 'adds a section') assert.equal(s.rereviews('critic').length, 1, next);
    if (next.endsWith('replies'))
      await s.update({
        threads: resolved().map((/** @type {any} */ th) => ({ ...th, comments: [...th.comments, { author: '@author', text: 'It says so now.' }] })),
      });
    await s.settle();
    assert.equal(s.rereviews('critic').length, 2, next);
    assert.match(formatMessage(s.rereviews('critic')[1].message), /critic-1/);
    // Once is enough: the next update, with nothing new from its starter, asks no one.
    await s.update({ title: 'plan-3.md', threads: resolved() });
    await s.settle();
    assert.equal(s.rereviews('critic').length, 2, `${next}, and then nothing new`);
  }
});

test('#2216 a word in someone else’s addressed thread asks no one again', async () => {
  const s = setup();
  await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', comments: [{ line: 5, text: 'How fast?' }] });
  await s.settle();
  const resolved = () => s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, status: 'resolved' }));
  await s.update({ threads: resolved() });
  await s.settle();
  const perfs = s.item().block.threads.find((/** @type {any} */ th) => th.comments[0].author === '@perf').id;
  await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [{ threadId: perfs, text: 'I’d like to know too.' }] });
  await s.settle();
  await s.update({ title: 'plan-2.md', threads: resolved() });
  await s.settle();
  assert.deepEqual([s.rereviews('critic').length, s.rereviews('perf').length], [1, 1]);
});

test('9.9 a re-review gives the reviewer 50 of its threads that wait, the newest, and says how to read the rest', async () => {
  const s = setup();
  for (let k = 0; k < 60; k += 30)
    await s.rt.toolsFor(s.critic.id).review_block({
      blockId: 'plan',
      verdict: 'request_changes',
      comments: Array.from({ length: 30 }, (_v, i) => ({ line: 3, text: `Point ${k + i}.` })),
    });
  await s.settle();
  await s.update({ threads: s.item().block.threads.map((th) => ({ id: th.id, status: 'resolved' })) });
  await s.settle();
  const [asked] = s.rereviews('critic');
  assert.equal(asked.message.event.values.threads.length, 50);
  assert.ok(
    asked.message.event.values.threads.some((/** @type {any} */ t) => t.threadId === 'critic-60'),
    'the newest',
  );
  assert.match(formatMessage(asked.message), /10 more of your threads wait: read_message \{ id: "it_\w+" \} reads the review’s threads a page at a time\./);
});
