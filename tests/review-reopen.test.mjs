// #2216: a reply in a finished thread opens it again, whoever replies, and nothing else of the author's does
// (designs/architecture/review-threads.md, “Reopening a finished thread”).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, sleep, V1 } from './review-rereview-fixture.mjs';

const on = (/** @type {number} */ line, /** @type {string} */ text) => ({ line, text });
/** A room where critic commented on line 3 and perf on line 5 (critic-1, perf-2). */
async function reviewed() {
  const s = setup();
  await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [on(3, 'Why first?')] });
  await s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', comments: [on(5, 'Fine.')] });
  await s.settle();
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
  const mark = (/** @type {string} */ status, /** @type {any} */ block = {}) =>
    s.update({ ...block, threads: s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, status })) });
  return { ...s, critic0: s.critic, critic, mark };
}

test('#2216 the author’s reply in a resolved thread reopens it: addressed and its starter asked, or open when sent open', async () => {
  for (const [sent, then] of [
    ['resolved', 'addressed'],
    ['open', 'open'],
  ]) {
    const s = await reviewed();
    assert.equal((await s.critic({ resolve: ['critic-1'] })).ok, true);
    await s.settle();
    const said = (/** @type {any} */ th) => ({ ...th, status: sent, comments: [...th.comments, { author: '@author', text: 'One more question?' }] });
    await s.update({ threads: s.item().block.threads.map((/** @type {any} */ th) => (th.id === 'critic-1' ? said(th) : th)) });
    assert.equal(s.thread('critic-1').status, then);
    await s.settle();
    assert.equal(s.rereviews('critic').length, then === 'addressed' ? 1 : 0);
  }
});

test('#2216 an author’s status alone never reopens what its starter or the person settled, as a stale copy would', async () => {
  const s = await reviewed();
  const stale = structuredClone(s.item().block.threads);
  assert.equal((await s.critic({ resolve: ['critic-1'] })).ok, true);
  await s.update({ title: 'Renamed', threads: stale });
  assert.equal(s.thread('critic-1').status, 'resolved', 'sent open, as it was read before');
  await s.mark('resolved');
  assert.equal(s.thread('perf-2').status, 'addressed');
  await s.update({ title: 'Again', threads: stale });
  assert.equal(s.thread('perf-2').status, 'addressed', 'and an addressed one waits on its starter');
  await s.settle();
});

test('6.10 a reply to a thread whose text the same update takes opens it, sent resolved or not, unless it’s sent resolved to one that’s done', async () => {
  const s = await reviewed();
  await s.critic({ resolve: ['critic-1'] });
  await s.settle();
  const threads = s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, comments: [...th.comments, { author: '@author', text: 'Reworded.' }] }));
  await s.update({ content: V1.replace('We index first.', 'We index last.').replace('Last line.', 'The end.'), previous: V1, threads });
  // critic-1 is sent as it is, resolved, so with its text gone it’s done; perf-2, sent open, asks something.
  assert.deepEqual([s.thread('critic-1').status, s.thread('perf-2').status], ['resolved', 'open']);
  assert.deepEqual(
    [s.thread('critic-1'), s.thread('perf-2')].map((t) => [Boolean(t.outdated), t.comments.at(-1).text]),
    [
      [true, 'Reworded.'],
      [true, 'Reworded.'],
    ],
  );
  await s.settle();
});

test('#2216 a notice of the person’s that a reply overtook stays overtaken, though the thread comes to read the same again', async () => {
  /** @type {(() => void) | null} */
  let release = null;
  let hold = false;
  const s = setup(async (handle) => {
    if (handle !== 'author' || !hold) return;
    hold = false;
    await new Promise((r) => (release = () => r(undefined)));
  });
  const critic = async (/** @type {any} */ args) =>
    assert.equal((await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args })).ok, true);
  await critic({ comments: [on(3, 'Why first?')] });
  await s.settle();
  hold = true;
  s.rt.sendMessage(s.t.id, { text: '@author go' });
  for (let i = 0; i < 200 && !release; i++) await sleep(5);
  await s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  await critic({ comments: [{ threadId: 'critic-1', text: 'Not yet.' }] });
  assert.equal(s.thread('critic-1').status, 'open');
  await critic({ resolve: ['critic-1'] });
  // Resolved again, but by critic: the author’s reply reopens it, as it would any.
  await s.update({
    threads: s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, comments: [...th.comments, { author: '@author', text: 'One more?' }] })),
  });
  assert.equal(s.thread('critic-1').status, 'addressed');
  /** @type {any} */ (release)();
  await s.settle();
});

test('#2216 a reply reopens a thread off the draft while its quote is there twice, however near', async () => {
  const s = setup();
  const quote = { line: 3, col: 4, endLine: 3, endCol: 8, quote: 'index', text: 'Which index?' };
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
  assert.equal((await critic({ comments: [quote] })).ok, true);
  await s.settle();
  const gone = V1.replace('index', 'sort');
  await s.update({ content: gone, previous: V1 });
  await s.update({ content: gone.replace('Then we cache.', 'An index, and an index.'), previous: gone });
  assert.equal((await critic({ comments: [{ threadId: 'critic-1', text: 'Still?' }] })).ok, true);
  assert.deepEqual([s.thread('critic-1').status, Boolean(s.thread('critic-1').outdated)], ['open', true]);
  await s.settle();
});

test('#2216 a thread whose line went asks its reviewer, though the line now there reads the same', async () => {
  const s = setup();
  const was = ['one() {', '}', 'two() {', '}'].join('\n');
  await s.update({ content: was });
  assert.equal((await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, comments: [on(2, 'Empty?')] })).ok, true);
  await s.settle();
  await s.update({ content: 'two() {\n}', previous: was });
  assert.equal(s.thread('critic-1').status, 'outdated');
  await s.settle();
  assert.equal(s.rereviews('critic').length, 1);
});
