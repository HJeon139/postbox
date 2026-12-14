// The status an author’s entry leaves on a comment, and what never changes it: “Author sends” in designs/review-cases.md,
// “Every state against every action”, and rows 6.9, 6.10 and 6.22 (#2217), on the real Runtime.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOP_LIMIT } from '../shared/limits.mjs';
import { PERSON } from '../shared/review-comments.mjs';
import { standing, waitsOn } from '../shared/review-states.mjs';
import * as arrange from './arrange.mjs';
import { LINES, on, room } from './review-updates-fixture.mjs';

/** What an entry sends, in the order of the columns below. */
const SENDS = [
  { status: 'resolved' },
  { status: 'open' },
  { comments: [{ text: 'New.' }] },
  { status: 'open', comments: [{ text: 'New.' }] },
  { status: 'resolved', comments: [{ text: 'New.' }] },
];
/** Each state, and what it becomes: resolved, open, words, words with open, words with resolved. */
const TABLE = /** @type {const} */ ([
  ['open', { status: 'open' }, ['addressed', 'open', 'open', 'open', 'addressed']],
  ['addressed', { status: 'addressed' }, ['addressed', 'addressed', 'addressed', 'open', 'addressed']],
  ['resolved', { status: 'resolved' }, ['resolved', 'resolved', 'open', 'open', 'addressed']],
  ['outdated', { gone: true }, ['outdated', 'outdated', 'open', 'open', 'outdated']],
  ['resolved, its text gone', { status: 'resolved', gone: true }, ['resolved', 'resolved', 'open', 'open', 'resolved']],
]);

for (const [state, with_, becomes] of TABLE)
  for (const by of state === 'addressed' ? ['@critic', PERSON] : ['@critic', PERSON, '@author'])
    test(`a comment of ${by}’s that’s ${state} becomes ${becomes.join(', ')}, by what its review’s author sends`, async () => {
      for (const [i, sends] of SENDS.entries()) {
        const s = room([on('a', { by, ...with_ })]);
        await s.short([{ id: 'a', ...sends }]);
        // Its own is settled by its author, so never waits to be.
        const then = by === '@author' && becomes[i] === 'addressed' ? 'resolved' : becomes[i];
        assert.deepEqual([s.thread('a').status, s.thread('a').comments.length], [then, sends.comments ? 2 : 1], JSON.stringify(sends));
        // addressed means resolved: which of them it is, is its starter’s.
        if (sends.status !== 'resolved') continue;
        const again = room([on('a', { by, ...with_ })]);
        await again.short([{ id: 'a', ...sends, status: 'addressed' }]);
        assert.deepEqual(again.thread('a'), s.thread('a'));
      }
    });

test('what the author is told of a comment it can’t settle or open by a status alone', async () => {
  const s = room([
    on('a', { gone: true }),
    on('b', { status: 'resolved' }),
    on('c', { gone: true }),
    on('d', { gone: true }),
    on('e', { status: 'addressed' }),
  ]);
  const said = await s.short([
    { id: 'a', status: 'resolved' },
    { id: 'b', status: 'open' },
    { id: 'c', status: 'resolved', comments: [{ text: 'Done.' }] },
    { id: 'd', status: 'resolved', comments: [{ text: 'Done.' }] },
    { id: 'e', status: 'open' },
  ]);
  assert.match(said, /a is outdated: its text is gone from the draft, so it wasn’t resolved, and nothing more is needed\./);
  assert.match(said, /b stays resolved: only a new comment opens a thread again\. e stays addressed: only/);
  assert.match(said, /The text of c and d is gone from the draft, so they’re done, with your replies in them\./);
});

/** A room whose author is at work on what it read, with a review someone changes meanwhile. @param {any[]} threads */
async function working(threads) {
  let hold = false;
  /** @type {(() => void)[]} */
  const gates = [];
  const s = room(threads, (handle) => (hold && handle === 'author' ? new Promise((ok) => gates.push(() => ok(undefined))) : undefined));
  hold = true;
  s.rt.sendMessage(s.t.id, { text: '@author go on' });
  for (let i = 0; i < 200 && !gates.length; i++) await new Promise((ok) => setTimeout(ok, 5));
  return {
    ...s,
    sets: (/** @type {string} */ status) => s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'a', status }),
    critic: async (/** @type {any} */ args) => {
      const r = await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: 2, ...args });
      assert.equal(r.ok, true, r.message);
    },
    /** The wake chain at its cap, so nothing critic says wakes the author. */
    capped: () => s.rt.threads.patch(s.t.id, { hops: HOP_LIMIT }),
    async done() {
      hold = false;
      for (const end of gates.splice(0)) end();
      await s.settle();
    },
  };
}

test('6.9 a status the person set that the author hasn’t read stands, with the author’s words added, and it’s told', async () => {
  for (const [was, sets, sends] of /** @type {const} */ ([
    ['open', 'resolved', { comments: [{ text: 'One thing.' }] }],
    ['open', 'resolved', { status: 'open' }],
    ['resolved', 'open', { status: 'resolved', comments: [{ text: 'Done.' }] }],
    ['addressed', 'open', { status: 'resolved' }],
  ])) {
    const s = await working([on('a', { status: was })]);
    await s.sets(sets);
    const said = await s.short([{ id: 'a', ...sends }]);
    assert.equal(s.thread('a').status, sets, `${was}, set ${sets}`);
    assert.equal(s.thread('a').comments.length, 'comments' in sends ? 2 : 1);
    const did = sets === 'open' ? 'reopened' : 'resolved';
    assert.match(said, new RegExp(`The person ${did} a, which you haven’t read yet, so it stays ${sets}; you’ll hear of it in your next turn\\.`));
    await s.done();
    // Read, the status is the author’s to change again.
    if (sets === 'open') {
      s.rt.sendMessage(s.t.id, { text: '@author carry on' });
      await s.settle();
      await s.short([{ id: 'a', status: 'resolved' }]);
      assert.equal(s.thread('a').status, 'addressed');
    }
    await s.settle();
  }
});

test('6.9 only the newest change of a status counts: what the person set before a reviewer’s reply doesn’t come back', async () => {
  const s = await working([on('a')]);
  await s.sets('resolved');
  await s.critic({ comments: [{ threadId: 'a', text: 'Not yet.' }] });
  assert.equal(s.thread('a').status, 'open');
  assert.match(await s.short([{ id: 'a', status: 'resolved' }]), /critic reopened a, which you haven’t read yet, so it stays open/);
  await s.critic({ resolve: ['a'] });
  await s.short([{ id: 'a', comments: [{ text: 'One more?' }] }]);
  assert.equal(s.thread('a').status, 'open', 'once critic settles it, nothing unread holds it');
  await s.done();
});

test('6.9 a reopening its reviewer settled since is past, so it holds nothing the author does later', async () => {
  const s = await working([on('a', { status: 'resolved' })]);
  await s.critic({ reopen: ['a'] });
  await s.critic({ resolve: ['a'] });
  await s.short([
    { id: 'a', comments: [{ text: 'One more?' }] },
    { id: 'a', status: 'resolved' },
  ]);
  assert.equal(s.thread('a').status, 'addressed');
  await s.done();
});

test('6.9 what the person set is past once a reviewer’s reply changed it, though the chain’s cap kept the author from hearing it', async () => {
  const s = await working([on('a')]);
  await s.sets('resolved');
  s.capped();
  await s.critic({ comments: [{ threadId: 'a', text: 'Not yet.' }] });
  await s.short([
    { id: 'a', status: 'resolved' },
    { id: 'a', status: 'open', comments: [{ text: 'Wait, no.' }] },
  ]);
  assert.equal(s.thread('a').status, 'open');
  await s.critic({ resolve: ['a'] });
  await s.short([{ id: 'a', comments: [{ text: 'One more?' }] }]);
  assert.equal(s.thread('a').status, 'open', 'resolved as the person set it once, but by critic, so a reply opens it');
  await s.done();
});

test('6.9 an unread status the thread no longer has holds nothing: this update’s text took the comment the person reopened', async () => {
  const s = await working([on('a', { status: 'resolved' })]);
  await s.sets('open');
  const said = await s.send({ content: LINES.toSpliced(1, 1).join('\n'), threads: [{ id: 'a', comments: [{ text: 'Cut.' }] }] });
  assert.equal(s.thread('a').status, 'open', 'the author’s reply opens it');
  assert.doesNotMatch(said, /which you haven’t read yet/);
  await s.done();
});

test('6.9 a reviewer’s new comment, or its words in an open one, hold nothing back', async () => {
  const s = await working([on('a')]);
  await s.critic({
    comments: [
      { threadId: 'a', text: 'Also this.' },
      { line: 5, text: 'And here?' },
    ],
  });
  const { id } = s.threads().at(-1);
  await s.short(['a', id].map((x) => ({ id: x, status: 'resolved' })));
  assert.deepEqual([s.thread('a').status, s.thread(id).status], ['addressed', 'addressed']);
  await s.done();
});

test('6.10 one call leaves every comment as the revision and then its entries would in two', async () => {
  const states = TABLE.map(([, with_], i) => on(`s${i}`, { ...with_, line: i + 1 }));
  for (const cut of [0, 2, 4])
    for (const sends of SENDS) {
      const entries = states.map(({ id }) => ({ id, ...sends }));
      const content = LINES.toSpliced(cut, 1).join('\n');
      const [one, two] = [room(states), room(states)];
      await one.send({ content, threads: entries });
      await two.send({ content });
      await two.short(entries);
      assert.deepEqual(one.threads(), two.threads(), `line ${cut + 1} cut, ${JSON.stringify(sends)}`);
      assert.deepEqual([one.item().revision, two.item().revision], [3, 3]);
    }
});

for (const how of ['dismissed', 'withdrawn'])
  test(`6.22 entries on a ${how} review are written on it, and it stays closed, with nobody asked`, async () => {
    const s = room([on('a')]);
    if (how === 'dismissed') await s.rt.act(s.t.id, s.item().id, 'dismiss', {});
    else assert.equal((await s.call({ id: 'plan', withdraw: 'Superseded.' })).ok, true);
    await s.settle();
    const heard = s.heard.length;
    const asks = () => s.rt.delivery.inbox(s.critic.id).filter((/** @type {any} */ e) => e.source === 'rereview').length;
    for (const send of [s.short, (/** @type {any[]} */ threads) => s.send({ threads })]) {
      const said = await send([{ id: 'a', status: 'resolved', comments: [{ text: 'Done.' }] }]);
      assert.match(said, /it’s still closed/);
      await s.settle();
      assert.ok(s.item().closed);
      assert.equal(asks(), 0);
      assert.deepEqual([s.thread('a').status, s.words('a').length, s.item().revision, s.heard.length], ['addressed', 2, 2, heard]);
    }
  });

test('an update that says nothing new, in either form, clears no verdict and asks no one', async () => {
  const s = room([on('a', { status: 'resolved' })]);
  assert.equal((await s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', revision: 2, verdict: 'approve' })).ok, true);
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] }, 2);
  await s.settle();
  const was = structuredClone(s.item());
  const heard = s.heard.length;
  for (const entries of [[], [{ id: 'a', status: 'resolved' }], [{ id: 'nope', status: 'resolved' }], s.threads()]) {
    await s.short(entries);
    await s.send({ threads: entries });
    await s.settle();
    assert.deepEqual([s.item().block, s.item().revision, s.item().reviews, s.item().answered], [was.block, was.revision, was.reviews, was.answered]);
    assert.deepEqual(
      [PERSON, s.perf.personaId].map((who) => standing(s.item(), who)),
      ['approve', 'approve'],
    );
    assert.equal(s.heard.length, heard);
  }
});

/** critic’s two comments, the first addressed, and then “Not yet.” from it there. */
async function notYet() {
  const s = room([]);
  const critic = async (/** @type {any} */ args) => {
    const r = await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
    assert.equal(r.ok, true, r.message);
  };
  await critic({ comments: [3, 4].map((line) => ({ line, text: `Why ${line}?` })) });
  await s.settle();
  const [a, b] = s.threads().map((/** @type {any} */ t) => t.id);
  await s.short([{ id: a, status: 'resolved', comments: [{ text: 'Done.' }] }]);
  await s.settle();
  await critic({ comments: [{ threadId: a, text: 'Not yet.' }] });
  await s.settle();
  const asked = () => s.rereviews('critic').length;
  assert.equal(asked(), 1);
  return { ...s, a, b, asked };
}

test('a reviewer that said “not yet” is asked again once the author answers there, not at any update before', async () => {
  const s = await notYet();
  for (const entries of [
    [],
    [{ id: 'nope', status: 'resolved' }],
    s.threads(),
    [{ id: s.a, status: 'resolved' }],
    [{ id: s.b, comments: [{ text: 'Looking.' }] }],
  ]) {
    await s.short(entries);
    await s.settle();
    assert.equal(s.asked(), 1, JSON.stringify(entries));
  }
  await s.short([{ id: s.a, status: 'resolved', comments: [{ text: 'Fixed there too.' }] }]);
  await s.settle();
  assert.equal(s.asked(), 2);
});

test('a reviewer that said “not yet” is asked again by a revision too, wherever it changes the text', async () => {
  const s = await notYet();
  await s.send({ content: `${LINES.join('\n')}\nMore.` });
  await s.settle();
  assert.equal(s.asked(), 2);
});

test('an update that changes nothing keeps the person’s comments on a review answered before they were threads', async () => {
  const s = room([on('critic-1', { status: 'resolved' })]);
  const entry = { handle: 'critic', personaId: s.critic.personaId, verdict: 'comment', revision: 2, threads: ['critic-1'], at: 1 };
  const answer = { action: 'submit', values: { verdict: 'request_changes', comments: [{ line: 3, text: 'Shorter.' }] }, revision: 2, read: true };
  arrange.setItem(s.rt, s.t.id, s.item().id, { answered: true, answer, reviews: [entry] });
  await s.short([{ id: 'nope', status: 'resolved' }]);
  const theirs = s.threads().at(-1);
  assert.deepEqual([theirs.status, theirs.comments], ['open', [{ author: PERSON, text: 'Shorter.' }]]);
  await s.short([{ id: 'nope', status: 'resolved' }]);
  assert.equal(waitsOn(s.item()), 'author', 'and it waits for the answer to them');
  await s.short([{ id: theirs.id, status: 'resolved' }]);
  assert.equal(s.thread(theirs.id).status, 'addressed');
  await s.settle();
});
