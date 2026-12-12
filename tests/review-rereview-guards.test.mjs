// #2216: each of the re-review's guards, held by a test: whose threads ask, what is listed, what a reviewer may settle,
// and that a reply reopens a finished thread (designs/architecture/review-threads.md, “Reopening a finished thread”).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { setup, sleep, V1 } from './review-rereview-fixture.mjs';

const on = (/** @type {number} */ line, /** @type {string} */ text) => ({ line, text });
/** A room where critic commented on line 3 and perf on line 5 (critic-1, perf-2). */
async function reviewed() {
  const s = setup();
  s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [on(3, 'Why first?')] });
  s.rt.toolsFor(s.perf.id).review_block({ blockId: 'plan', comments: [on(5, 'Fine.')] });
  await s.settle();
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', ...args });
  const mark = (/** @type {string} */ status, /** @type {any} */ block = {}) =>
    s.update({ ...block, threads: s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, status })) });
  return { ...s, critic0: s.critic, critic, mark };
}
const V2 = V1.replace('We index first.', 'We index last.');

test('#2216 an addressed thread whose text then changes asks again; a resolved one, the author’s and the person’s don’t', async () => {
  const s = await reviewed();
  s.mark('resolved');
  await s.settle();
  assert.equal(s.rereviews('critic').length, 1);
  s.update({ content: V2, previous: V1 });
  await s.settle();
  assert.equal(s.rereviews('critic').length, 2, 'addressed still waits on its starter');
  assert.equal(s.thread('critic-1').status, 'outdated');

  const done = await reviewed();
  assert.equal(done.critic({ resolve: ['critic-1'] }).ok, true);
  done.rt.act(done.t.id, done.item().id, 'submit', { verdict: 'comment', comments: [on(3, 'Mine.')] }, 1);
  await done.settle();
  const own = { id: 'own-1', status: 'open', line: 3, comments: [{ author: '@author', text: 'Note.' }] };
  done.item().answer.read = true;
  done.update({ threads: [...done.item().block.threads, own] });
  done.update({ content: V2, previous: V1 });
  await done.settle();
  assert.deepEqual(
    done.heard.filter((h) => h.message.event?.action === 'rereview'),
    [],
  );
});

test('#2216 a quote that follows while its line changes around it asks its reviewer', async () => {
  const s = setup();
  const quote = { line: 3, col: 4, endLine: 3, endCol: 8, quote: 'index', text: 'Which index?' };
  s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [quote] });
  await s.settle();
  s.update({ content: V2, previous: V1 });
  await s.settle();
  assert.equal(s.thread('critic-1').status, 'open', 'the quote is still there');
  assert.equal(s.rereviews('critic').length, 1);
  const said = formatMessage(s.rereviews('critic')[0].message);
  assert.match(said, /\(open, thread critic-1\), now “We index last\.”: @critic: Which index\?/);
  assert.match(said, new RegExp(`read_message \\{ id: "${s.item().id}" \\}`), 'the item’s id, which no other block shares');
});

test('#2216 a retired reviewer gets no re-review, and each reviewer reads only its own threads', async () => {
  const s = await reviewed();
  s.rt.s.sessions[s.perf.id].retiredFork = { at: Date.now() };
  s.mark('resolved');
  await s.settle();
  assert.equal(s.rereviews('perf').length, 0);
  // The re-review alone, without the room’s catch-up after it.
  const [said] = formatMessage(s.rereviews('critic')[0].message).split('\n\n[Postbox] Background');
  assert.match(said, /@author addressed your threads on “plan” in revision 1, the one you reviewed\./);
  assert.match(said, /thread critic-1/);
  assert.doesNotMatch(said, /perf-2/);
});

test('#2216 what a review may settle is checked: ids as strings, and an outdated thread says a reply reopens it', async () => {
  const s = await reviewed();
  for (const bad of [{ resolve: 'critic-1' }, { reopen: [1] }]) assert.match(s.critic(bad).message, /is a list of thread ids/);
  assert.match(s.critic({}).message, /A review gives comments, a verdict, or threads/);
  s.update({ content: V2, previous: V1 });
  await s.settle();
  const r = s.critic({ reopen: ['critic-1'] });
  assert.equal(r.ok, false);
  assert.match(r.message, /critic-1 is outdated: its text is gone from the draft\. A comment with threadId: "critic-1" reopens it\./);
});

test('#2216 a thread its starter resolved stays resolved when the author sends it resolved again', async () => {
  const s = await reviewed();
  assert.equal(s.critic({ resolve: ['critic-1'] }).ok, true);
  s.mark('resolved');
  assert.equal(s.thread('critic-1').status, 'resolved');
  assert.equal(s.thread('perf-2').status, 'addressed');
  await s.settle();
});

test('#2216 a reviewer’s reply in a resolved or outdated thread reopens it, and its author can address it again', async () => {
  const s = await reviewed();
  s.critic({ resolve: ['critic-1'] });
  s.critic({ comments: [{ threadId: 'critic-1', text: 'Actually no.' }] });
  assert.equal(s.thread('critic-1').status, 'open');
  await s.settle();
  s.update({ content: V2, previous: V1 });
  assert.equal(s.thread('critic-1').status, 'outdated');
  await s.settle();
  assert.equal(s.critic({ comments: [{ threadId: 'critic-1', text: 'Last is worse.' }] }).ok, true);
  const open = s.thread('critic-1');
  assert.equal(open.status, 'open');
  assert.equal(open.outdated.revision, 1, 'its text is still gone, so it keeps its excerpt and is on no line of the draft');
  await s.settle();
  const before = s.rereviews('critic').length;
  s.mark('resolved');
  assert.equal(s.thread('critic-1').status, 'addressed');
  await s.settle();
  assert.equal(s.rereviews('critic').length, before + 1);
  assert.match(formatMessage(s.rereviews('critic').at(-1).message), /line 3 of revision 1 \(addressed, thread critic-1\)/);
});

test('#2216 an outdated thread reopens on its quote where the draft has it exactly once', async () => {
  const s = setup();
  const quote = { line: 3, col: 4, endLine: 3, endCol: 8, quote: 'index', text: 'Which index?' };
  s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [quote] });
  await s.settle();
  const gone = V1.replace('index', 'sort');
  s.update({ content: gone, previous: V1 });
  assert.equal(s.thread('critic-1').status, 'outdated');
  s.update({ content: `New.\n${V1}`, previous: gone });
  await s.settle();
  // The person may reopen it by a reply, as any who may reply.
  s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'comment', comments: [{ threadId: 'critic-1', text: 'Back again?' }] }, 3);
  const t = s.thread('critic-1');
  assert.deepEqual([t.status, t.line, t.col, t.outdated], ['open', 4, 4, undefined]);
  await s.settle();
});

test('#2216 a re-review lists the threads outdated since the reviewer’s last review, not those it has reviewed since', async () => {
  const s = await reviewed();
  s.update({ content: V2, previous: V1 });
  await s.settle();
  assert.equal(s.critic({ comments: [on(4, 'Cache what?')] }).ok, true);
  await s.settle();
  s.mark('resolved');
  await s.settle();
  const [said] = formatMessage(s.rereviews('critic').at(-1).message).split('\n\n[Postbox] Background');
  assert.match(said, /line 4 \(addressed/);
  assert.doesNotMatch(said, /outdated, thread critic-1/);
});

test('#2216 an author’s turn led by the person’s answer doesn’t take an agent’s review of the same block with it', async () => {
  /** @type {(() => void) | null} */
  let release = null;
  let held = false;
  const s = setup(async (handle) => {
    if (handle !== 'author' || held) return;
    held = true;
    await new Promise((r) => (release = () => r(undefined)));
  });
  s.rt.sendMessage(s.t.id, { text: '@author keep going' });
  for (let i = 0; i < 200 && !release; i++) await sleep(5);
  s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'comment', comments: [on(4, 'Mine.')] }, 1);
  s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', comments: [on(3, 'Why first?')] });
  assert.equal(s.rt.delivery.take(s.author.id, 'turn_lead').length, 1);
  /** @type {any} */ (release)();
  await s.settle();
});

test('#2216 the author’s reply in an outdated thread reopens it too: left open, or addressed when sent resolved', async () => {
  for (const [sent, then] of [
    ['outdated', 'open'],
    ['open', 'open'],
    ['resolved', 'addressed'],
  ]) {
    const s = await reviewed();
    s.update({ content: V2, previous: V1 });
    await s.settle();
    const asked = s.rereviews('critic').length;
    const gone = s.thread('critic-1');
    const r = s.update({
      threads: s
        .item()
        .block.threads.map((/** @type {any} */ th) =>
          th.id === gone.id ? { ...th, status: sent, comments: [...th.comments, { author: '@author', text: 'It is last now.' }] } : th,
        ),
    });
    assert.equal(s.thread('critic-1').status, then, sent);
    assert.deepEqual(s.thread('critic-1').outdated, gone.outdated);
    assert.doesNotMatch(r.message, /is outdated/);
    await s.settle();
    assert.equal(s.rereviews('critic').length, asked + (then === 'addressed' ? 1 : 0), 'addressed, it asks its starter');
  }
});

test('#2216 a thread its author started is never addressed, which would wait on no one: sent so, it’s resolved', async () => {
  const s = await reviewed();
  const own = { id: 'own-1', status: 'addressed', line: 4, comments: [{ author: '@author', text: 'Note.' }] };
  s.update({ threads: [...s.item().block.threads, own] });
  assert.equal(s.thread('own-1').status, 'resolved', 'new');
  s.mark('open');
  assert.equal(s.critic({ comments: [{ threadId: 'own-1', text: 'Why?' }] }).ok, true);
  s.mark('addressed');
  assert.equal(s.thread('own-1').status, 'resolved', 'one a reviewer replied in');
  assert.equal(s.thread('critic-1').status, 'addressed');
  assert.equal(s.critic({ resolve: ['critic-1'] }).ok, true);
  s.mark('addressed');
  assert.equal(s.thread('critic-1').status, 'resolved', 'and one its starter resolved stays so');
  await s.settle();
});

test('#2216 an agent that takes a gone reviewer’s handle isn’t asked to re-review for it', async () => {
  const s = await reviewed();
  // Another persona of the same name in the room, as one made after the reviewer was deleted is.
  s.rt.s.sessions[s.critic0.id].personaId = 'pe_other';
  s.mark('resolved');
  await s.settle();
  assert.equal(s.rereviews('critic').length, 0);
  assert.equal(s.rereviews('perf').length, 1);
});

test('#2216 the author’s reply in a resolved thread reopens it: addressed and its starter asked, or open when sent open', async () => {
  for (const [sent, then] of [
    ['resolved', 'addressed'],
    ['open', 'open'],
  ]) {
    const s = await reviewed();
    assert.equal(s.critic({ resolve: ['critic-1'] }).ok, true);
    await s.settle();
    const said = (/** @type {any} */ th) => ({ ...th, status: sent, comments: [...th.comments, { author: '@author', text: 'One more question?' }] });
    s.update({ threads: s.item().block.threads.map((/** @type {any} */ th) => (th.id === 'critic-1' ? said(th) : th)) });
    assert.equal(s.thread('critic-1').status, then);
    await s.settle();
    assert.equal(s.rereviews('critic').length, then === 'addressed' ? 1 : 0);
  }
});

test('#2216 an author’s status alone never reopens what its starter or the person settled, as a stale copy would', async () => {
  const s = await reviewed();
  const stale = structuredClone(s.item().block.threads);
  assert.equal(s.critic({ resolve: ['critic-1'] }).ok, true);
  s.update({ title: 'Renamed', threads: stale });
  assert.equal(s.thread('critic-1').status, 'resolved', 'sent open, as it was read before');
  s.mark('resolved');
  assert.equal(s.thread('perf-2').status, 'addressed');
  s.update({ title: 'Again', threads: stale });
  assert.equal(s.thread('perf-2').status, 'addressed', 'and an addressed one waits on its starter');
  await s.settle();
});

test('#2216 a reply to a thread whose text the same update takes leaves it outdated, and one resolved then reopens', async () => {
  const s = await reviewed();
  s.critic({ resolve: ['critic-1'] });
  await s.settle();
  const threads = s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, comments: [...th.comments, { author: '@author', text: 'Reworded.' }] }));
  s.update({ content: V1.replace('We index first.', 'We index last.').replace('Last line.', 'The end.'), previous: V1, threads });
  assert.deepEqual([s.thread('critic-1').status, s.thread('perf-2').status], ['addressed', 'outdated']);
  assert.ok(s.thread('critic-1').outdated);
  await s.settle();
});
