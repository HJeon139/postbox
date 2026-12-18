// The person’s long review send in parts (#2217; designs/review-cases.md, 9.6 and 9.7): each part is stored as it
// arrives, the review’s agents are woken once, by the last, and the turn gives the first 50 comments and where the
// rest are read. A send whose last part never comes is let go by the person’s next send there.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { busyHook } from '../server/busy-nudge.mjs';
import { takeable } from '../server/entry-held.mjs';
import { newerElsewhere } from '../server/newer-waiting.mjs';
import { armStall } from '../server/review-stall.mjs';
import { clockAction } from '../server/run-clock.mjs';
import { waitingText } from '../server/waiting-list.mjs';
import { buildEvent } from '../shared/events.mjs';
import { STALL_MS } from '../shared/review-parts.mjs';
import { reviewItem } from './review-item.mjs';
import { base, setup, sleep } from './review-rereview-fixture.mjs';

const note = (/** @type {number} */ i) => ({ line: 1 + (i % 5), text: `Point ${i}.` });
/** Part n of a send of `of`, each of 60 comments: parts may be smaller than a request takes. */
const partOf = (/** @type {number} */ n, /** @type {number} */ of, verdict = 'comment') => ({
  verdict: n === of ? verdict : 'comment',
  comments: Array.from({ length: 60 }, (_v, i) => note((n - 1) * 60 + i)),
  part: { send: 'send-1', n, of },
});
const sends = (/** @type {any} */ s) => s.heard.filter((/** @type {any} */ h) => h.handle === 'author' && h.message.kind === 'event');

test('9.6 a send in three parts is stored as each arrives, and wakes its author once, at the last, with every part', async () => {
  const s = setup();
  const id = s.item().id;
  await s.rt.act(s.t.id, id, 'submit', partOf(1, 3));
  await s.rt.act(s.t.id, id, 'submit', partOf(2, 3));
  await s.settle();
  assert.equal(reviewItem(s.rt, s.t.id, s.rt.store.item(s.t.id, id)).block.threads.length, 120, 'both parts are stored');
  assert.equal(sends(s).length, 0, 'no turn on half a review');
  await s.rt.act(s.t.id, id, 'submit', partOf(3, 3, 'request_changes'));
  await s.settle();
  const [turn] = sends(s);
  assert.equal(sends(s).length, 1);
  assert.equal([...(turn.message.earlier ?? []), turn.message.event].length, 3, 'one turn takes the three parts');
  const text = formatMessage(turn.message);
  assert.equal(text.match(/^- line \d+: Point \d+\./gm)?.length, 50, 'the first 50 comments in full');
  assert.equal(text.match(/^10 more comments of this send: read_message \{ id: "it_\w+" \} has them\.$/gm)?.length, 1);
  assert.match(text, /^\[Postbox\] 1 more part of this send, with 60 comments, aren’t given here: read_message \{ id: "it_\w+" \} has the first/m);
  assert.equal(
    text.match(/^60 more comments of this send: read_message \{ id: "it_\w+" \} has them\.$/gm)?.length,
    1,
    'the newest part’s, which says what to do next',
  );
});

test('9.6 the verdict counts once, with the last part', async () => {
  const s = setup();
  const id = s.item().id;
  for (let n = 1; n <= 3; n++) await s.rt.act(s.t.id, id, 'submit', partOf(n, 3, 'request_changes'));
  await s.settle();
  const mine = (s.rt.store.item(s.t.id, id).reviews ?? []).filter((/** @type {any} */ r) => r.person);
  assert.deepEqual(
    mine.flatMap((/** @type {any} */ r) => (r.verdict ? [r.verdict] : [])),
    ['request_changes'],
  );
});

test('9.7 a send whose last part never came wakes no one, until the person’s next send there, which takes it along', async () => {
  const s = setup();
  const id = s.item().id;
  await s.rt.act(s.t.id, id, 'submit', partOf(1, 3));
  await s.settle();
  assert.equal(sends(s).length, 0);
  await s.rt.act(s.t.id, id, 'submit', { verdict: 'comment', comments: [note(999)] });
  await s.settle();
  const [turn] = sends(s);
  assert.equal([...(turn?.message.earlier ?? []), turn?.message.event].length, 2);
});

test('9.7 a part is checked: its send’s id and place, and only the last carries a verdict', () => {
  const b = { type: 'review', id: 'plan' };
  const ok = (/** @type {any} */ v) => buildEvent(b, 'submit', { verdict: 'comment', comments: [note(1)], ...v }).ok;
  assert.equal(ok({ part: { send: 'a', n: 1, of: 2 } }), true);
  for (const part of [
    { send: 'a', n: 0, of: 2 },
    { send: 'a', n: 3, of: 2 },
    { send: 'a', n: 1, of: 1 },
    { send: '', n: 1, of: 2 },
    { send: 'a b', n: 1, of: 2 },
    'p',
  ])
    assert.equal(ok({ part }), false, JSON.stringify(part));
  assert.equal(buildEvent(b, 'submit', { verdict: 'approve', comments: [note(1)], part: { send: 'a', n: 1, of: 2 } }).ok, false);
  assert.equal(buildEvent(b, 'submit', { verdict: 'comment', comments: Array.from({ length: 201 }, (_v, i) => note(i)) }).ok, false);
  assert.match(
    buildEvent(b, 'submit', { verdict: 'comment', comments: [note(1)], part: { send: 'a', n: 1, of: 2 } }).voice,
    /^Sending a review, part 1 of 2 · 1 comment$/,
  );
});

test('9.6 while a send in parts isn’t all in, its author’s update, outcome and withdrawal change nothing and give no part', async () => {
  const s = setup();
  const id = s.item().id;
  await s.rt.act(s.t.id, id, 'submit', partOf(1, 3));
  const author = s.rt.toolsFor(s.author.id);
  const update = await author.update_block({ block: { ...base, content: `${s.item().block.content}\nMore.` } });
  assert.equal(update.ok, false);
  assert.match(update.message, /still sending their review of plan in parts/);
  assert.doesNotMatch(update.message, /Point 0\./, 'no part is given');
  for (const block of [
    { id: 'plan', withdraw: 'Done.' },
    { id: 'plan', outcome: 'Filed.' },
  ]) {
    const r = await author.update_block({ block });
    assert.equal(r.ok, false, JSON.stringify(block));
    assert.match(r.message, /still sending their review of plan in parts/);
  }
  assert.equal(s.rt.store.item(s.t.id, id).closed, undefined);
  assert.equal(s.rt.store.item(s.t.id, id).revision ?? 1, 1, 'no revision while it’s sent');
  assert.equal(s.rt.store.item(s.t.id, id).answer.read, false);
  await s.rt.act(s.t.id, id, 'submit', partOf(2, 3));
  await s.rt.act(s.t.id, id, 'submit', partOf(3, 3, 'request_changes'));
  await s.settle();
  const [turn] = sends(s);
  assert.equal([...(turn.message.earlier ?? []), turn.message.event].length, 3, 'the whole send, once');
});

test('9.7 a correction while a send isn’t all in lets none of it go: the agent hears it with the last part', async () => {
  const s = setup();
  const id = s.item().id;
  await s.rt.act(s.t.id, id, 'submit', partOf(1, 2));
  await s.rt.act(s.t.id, id, '@correct', { threadId: 'you-1-1', text: 'Point 0, better put.' });
  await s.settle();
  assert.equal(sends(s).length, 0, 'no turn on half a review');
  await s.rt.act(s.t.id, id, 'submit', partOf(2, 2));
  await s.settle();
  assert.equal(sends(s).length, 1);
});

test('9.7 a part that waits for the rest is no message that waits: no note, no nudge, and a run clock still starts', async () => {
  const s = setup();
  const id = s.item().id;
  await s.rt.act(s.t.id, id, 'submit', partOf(1, 2));
  await s.settle();
  const se = s.rt.store.pending.session(s.author.id);
  assert.equal(s.rt.delivery.waiting(s.author.id).length, 1, 'it is stored, for the last part to bring');
  assert.equal(waitingText(s.rt, se), '');
  assert.deepEqual(takeable(s.rt.delivery, s.author.id), []);
  clockAction(s.rt, s.author.id, { action: 'start', budgetS: 60 });
});

test('9.7 a part that waits for the rest is no newer message from the person, in a note or a turn’s prompt', async () => {
  const s = setup();
  await s.rt.act(s.t.id, s.item().id, 'submit', partOf(1, 2));
  await s.settle();
  // A turn of the author’s in another thread, taking an older message of the person’s.
  assert.deepEqual(newerElsewhere(s.rt, s.author.id, 'th_elsewhere', [{ from: 'you', at: 0, threadId: 'th_elsewhere' }]), []);
});

test('9.7 a part that waits for the rest doesn’t ring the busy nudge in a long turn', async () => {
  const s = setup();
  const turn = { sessionId: s.author.id, closed: false };
  // At work in a long turn: what’s sent to it waits, and no other turn starts.
  s.rt.turns.get = (/** @type {string} */ id) => (id === s.author.id ? turn : undefined);
  s.rt.running.busy = (/** @type {string} */ id) => id === s.author.id;
  s.rt.config.busyMs = 1;
  /** @type {string[]} */
  const said = [];
  busyHook(s.rt, turn).busy?.((text) => said.push(text));
  await sleep(20);
  await s.rt.act(s.t.id, s.item().id, 'submit', partOf(1, 2));
  s.rt.bus.emit('entry.held', { sessionId: s.author.id });
  assert.deepEqual(said, []);
  // The whole send does.
  await s.rt.act(s.t.id, s.item().id, 'submit', partOf(2, 2));
  s.rt.bus.emit('entry.held', { sessionId: s.author.id });
  assert.equal(said.length, 1);
});

test('9.7 a send that stops partway reaches its author as it stands after 10 minutes, told the rest didn’t come, and its updates work again', async () => {
  const s = setup();
  let now = Date.now();
  s.rt.delivery.now = () => now;
  const id = s.item().id;
  await s.rt.act(s.t.id, id, 'submit', partOf(1, 3));
  await s.settle();
  const author = s.rt.toolsFor(s.author.id);
  const revise = () => author.update_block({ block: { ...base, content: `${s.item().block.content}\nMore.` } });
  assert.match((await revise()).message, /still sending/, 'held while the send may go on');
  const { at } = s.rt.delivery.waiting(s.author.id)[0];
  now = at + STALL_MS - 1;
  s.rt.delivery.wake(s.author.id);
  await s.settle();
  assert.equal(sends(s).length, 0, 'not yet');
  now = at + STALL_MS;
  s.rt.delivery.wake(s.author.id);
  await s.settle();
  assert.equal(sends(s).length, 1, 'let go, once');
  assert.match(
    formatMessage(sends(s)[0].message),
    /part 1 of 3 of the person’s send; the rest didn’t come\. The rest stays in their draft; if it comes, it comes as a send of its own\./,
  );
  const r = await revise();
  assert.equal(r.ok, true, r.message);
  // A part that comes after is a send of its own, held for the rest of it.
  await s.rt.act(s.t.id, id, 'submit', { ...partOf(2, 3), revision: s.item().revision }, s.item().revision);
  await s.settle();
  assert.equal(sends(s).length, 1);
});

test('9.7 a part that waits arms a wake for when the send would stall, so nothing has to come to let it go', async () => {
  const s = setup();
  s.rt.delivery.stallMs = 5;
  await s.rt.act(s.t.id, s.item().id, 'submit', partOf(1, 2));
  // The wake is a timer: waited for until it fires, up to a deadline, so a loaded machine doesn't fail it.
  for (const until = Date.now() + 5_000; !sends(s).length && Date.now() < until; ) {
    await sleep(20);
    await s.settle();
  }
  assert.equal(sends(s).length, 1);
});

test('9.7 a stall wake that fires before the send has stalled waits for the stall, so the send still goes', async () => {
  const s = setup();
  await s.rt.act(s.t.id, s.item().id, 'submit', partOf(1, 2));
  await s.settle();
  const [part] = s.rt.delivery.waiting(s.author.id);
  // Node’s timers can fire up to 1 ms before Date.now() reaches the time they were set for. On a mock clock whose
  // Date reads 1 ms behind its timers while the wake comes due, that early fire is certain.
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: part.at });
  const now = Date.now;
  try {
    armStall(s.rt, s.author.id, part.at);
    Date.now = () => now() - 1;
    mock.timers.tick(STALL_MS);
    Date.now = now;
    mock.timers.tick(1);
  } finally {
    Date.now = now;
    mock.timers.reset();
  }
  await s.settle();
  assert.equal(sends(s).length, 1, 'let go once it stalled');
});

test('9.7 a send let go at 10 minutes and then resumed is held anew, wakes once at its last part, and isn’t told it’s a part', async () => {
  const s = setup();
  let now = Date.now();
  s.rt.delivery.now = () => now;
  const id = s.item().id;
  await s.rt.act(s.t.id, id, 'submit', partOf(1, 3, 'request_changes'));
  const { at } = s.rt.delivery.waiting(s.author.id)[0];
  now = at + STALL_MS;
  s.rt.delivery.wake(s.author.id);
  await s.settle();
  assert.equal(sends(s).length, 1, 'part 1, let go');
  // The review opened again, minutes later by the clock its parts are stamped with: the page sends the rest as the
  // same send, numbered on.
  s.rt.delivery.now = () => Date.now();
  await s.rt.act(s.t.id, id, 'submit', partOf(2, 3, 'request_changes'));
  await s.settle();
  assert.equal(sends(s).length, 1, 'held anew');
  await s.rt.act(s.t.id, id, 'submit', partOf(3, 3, 'request_changes'));
  await s.settle();
  assert.equal(sends(s).length, 2, 'once, at its last part');
  const rest = sends(s)[1].message;
  assert.equal([...(rest.earlier ?? []), rest.event].length, 2);
  assert.doesNotMatch(formatMessage(rest), /of the person’s send; the rest didn’t come/);
  const mine = (s.rt.store.item(s.t.id, id).reviews ?? []).filter((/** @type {any} */ r) => r.person && r.verdict);
  assert.deepEqual(
    mine.map((/** @type {any} */ r) => r.verdict),
    ['request_changes'],
  );
});

test('9.7 a part already stored, as two tabs resuming one send each send it, is taken once and adds nothing', async () => {
  const s = setup();
  const id = s.item().id;
  for (const n of [1, 1]) assert.equal((await s.rt.act(s.t.id, id, 'submit', partOf(n, 2))).ok, true);
  await s.settle();
  assert.equal(reviewItem(s.rt, s.t.id, s.rt.store.item(s.t.id, id)).block.threads.length, 60, 'its comments once');
  assert.equal(s.rt.delivery.waiting(s.author.id).length, 1, 'one entry');
  for (const n of [2, 2]) assert.equal((await s.rt.act(s.t.id, id, 'submit', partOf(n, 2, 'approve'))).ok, true);
  await s.settle();
  assert.equal(reviewItem(s.rt, s.t.id, s.rt.store.item(s.t.id, id)).block.threads.length, 120);
  assert.equal(sends(s).length, 1, 'one turn, for the whole send');
  assert.equal([...(sends(s)[0].message.earlier ?? []), sends(s)[0].message.event].length, 2);
});

test('9.7 a part numbered as one the review has, with other comments, is refused, never taken as in already', async () => {
  const s = setup();
  const id = s.item().id;
  await s.rt.act(s.t.id, id, 'submit', partOf(1, 2));
  const other = { ...partOf(1, 2), comments: [note(900)] };
  await assert.rejects(
    async () => s.rt.act(s.t.id, id, 'submit', other),
    (/** @type {any} */ e) => e.status === 409 && e.code === 'part-other' && /sent before with other comments/.test(e.message),
  );
  assert.equal(reviewItem(s.rt, s.t.id, s.rt.store.item(s.t.id, id)).block.threads.length, 60, 'nothing added, and nothing said to be');
  assert.equal((await s.rt.act(s.t.id, id, 'submit', partOf(1, 2))).ok, true, 'the same part again is taken');
});
