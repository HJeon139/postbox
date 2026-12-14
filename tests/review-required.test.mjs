// Who must approve a review (#2221, designs/review-state.md): naming them, a verdict for the revision it read, an agent
// that leaves, and what an approval of the person’s settles. Rows 3a.3 to 3a.7, 3a.22, 3a.27 to 3a.32 and 3a.36e.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { joinConversation } from '../server/conversation-join.mjs';
import { requiredOf, reviewState, standing, waitsOn } from '../shared/review-states.mjs';
import { room, WHY } from './review-required-fixture.mjs';

const names = (/** @type {any} */ s) => requiredOf(s.item()).map((r) => r.handle ?? r.who);

test('3a.3 a list that names itself, someone not here, or no one isn’t shown, and the answer says whom it can name', async () => {
  const s = room({ shown: false });
  for (const [required, why] of [
    [['author'], /names you, and an author doesn’t approve its own review/],
    [['critc'], /names “critc”, who isn’t in this conversation/],
    [[], /names no one/],
    ['you', /required is a list of up to 50 names, such as \["critic", "you"\]/],
    [Array(51).fill('critic'), /a list of up to 50 names/],
    [[{ handle: 'critic' }], /a list of up to 50 names/],
  ]) {
    const r = s.show({ required });
    assert.equal(r.ok, false);
    assert.match(r.message, /** @type {RegExp} */ (why));
    assert.match(r.message, /It can name critic, perf and “you” for the person\..* The block wasn’t shown\.$/);
  }
  assert.equal(s.item(), undefined);
});

test('3a.4 a name is read without its @, in any case, and once; the person comes last', () => {
  const s = room({ required: ['you', '@Critic', 'you'] });
  assert.deepEqual(s.item().required, [{ who: s.who('critic'), handle: 'critic' }, { who: 'you' }]);
  assert.equal(Object.hasOwn(s.item().block, 'required'), false, 'and it isn’t in the block its author sends back');
});

test('3a.5, 3a.6 once given, the list stays: the same one says nothing, and another is left out of an update that stands', async () => {
  const s = room({ required: ['critic', 'you'] });
  for (const required of [undefined, ['critic', 'you'], ['you', '@critic']])
    assert.doesNotMatch((await s.update({ title: 'a.md', required })).message, /still requires/);
  const r = await s.update({ title: 'b.md', required: ['perf'] });
  assert.match(
    r.message,
    /plan still requires critic and the person: a review’s list doesn’t change\. To change it, withdraw this review and show a new one\./,
  );
  assert.deepEqual([s.item().block.title, names(s)], ['b.md', ['critic', 'you']]);
  await s.settle();
  assert.deepEqual(s.asks(), { critic: 1, perf: 0 });
  await s.done();
});

test('3a.7 a review with no list gains one until the person has sent anything on it', async () => {
  const s = room();
  await s.update({ required: ['critic'] });
  await s.settle();
  assert.deepEqual([names(s), s.asks()], [['critic'], { critic: 1, perf: 0 }]);
  await s.done();

  const late = room();
  await late.you('comment', WHY);
  await late.done();
  assert.match((await late.update({ required: ['critic'] })).message, /still requires the person/);
  assert.deepEqual(names(late), ['you']);
  await late.done();
});

test('3a.22 a verdict for a revision the reviewer didn’t read is refused whole, and then lands in the same turn', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.revise();
  const critic = (/** @type {any} */ args) => s.tools('critic').review_block({ blockId: 'plan', verdict: 'approve', ...args });
  const was = structuredClone(s.item());
  for (const [args, why] of [
    [
      { revision: 1 },
      /author revised plan to revision 2, and you reviewed revision 1\. Read it with read_message \{ id: "it_[^"]+" \}, then send your review with revision: 2\./,
    ],
    [{}, /plan is at revision 2\. Send your review again with the revision you read; if that isn’t 2, read it first\./],
    [{ revision: 7 }, /so there’s no revision 7\. read_message gives its revision/],
    [{ revision: '2' }, /revision is a number, such as revision: 2\./],
  ]) {
    const r = await critic(args);
    assert.equal(r.ok, false);
    assert.match(r.message, /** @type {RegExp} */ (why));
  }
  assert.deepEqual(s.item(), was, 'and nothing was written');
  assert.equal((await critic({ revision: 2 })).ok, true);
  assert.equal(reviewState(s.item()), 'accepted');
  await s.done();
});

test('on the first revision a verdict needs no revision', async () => {
  const s = room({ required: ['critic'] });
  assert.equal((await s.tools('critic').review_block({ blockId: 'plan', verdict: 'approve' })).ok, true);
});

test('3a.27 a required agent is removed: it’s off the list, and whoever is next is asked', async () => {
  const s = room({ required: ['critic', 'perf', 'you'] });
  await s.settle();
  await s.review('perf', 'approve');
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.deepEqual([names(s), waitsOn(s.item())], [['perf', 'you'], 'person']);
  assert.equal(s.need()?.kind, 'review');
  await s.done();
  assert.equal(s.told('no_review').length, 0, 'and its author isn’t told to ask it again');
});

test('3a.28 the only required agent is removed: the person is required, and asked', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.deepEqual([names(s), s.need()?.kind, s.rang.length], [['you'], 'review', 1]);
  await s.done();
});

test('3a.28 its only required agent removed, an accepted review stays accepted and rings nobody; changed, it’s the person’s', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'approve');
  assert.equal(s.show({ id: 'second', required: ['critic'] }).ok, true);
  await s.settle();
  await s.tools('critic').review_block({ blockId: 'second', verdict: 'approve' });
  await s.done();
  const both = () => /** @type {any[]} */ (s.store.pending.items(s.t.id)).filter((i) => i.kind === 'block');
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.deepEqual(both().map(reviewState), ['accepted', 'accepted']);
  assert.deepEqual([s.rang, s.need(), s.told('left').length], [[], null, 0]);

  // The agent that’s gone isn’t asked about the change, or waited on.
  const r = await s.revise();
  await s.settle();
  assert.deepEqual([names(s), waitsOn(s.item()), s.need()?.kind, s.rang.length], [['you'], 'person', 'review', 1]);
  assert.doesNotMatch(r.message, /critic/);
  await s.you('approve');
  await s.settle();
  assert.deepEqual([both().map(reviewState), s.need()], [['accepted', 'accepted'], null]);
  await s.done();
});

test('a closed review whose agent is removed asks no one and tells no one', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('perf', 'approve');
  await s.done();
  await s.tools('author').update_block({ block: { id: 'plan', withdraw: 'Not needed.' } });
  s.rt.deleteSession(s.se('critic').id);
  await s.done();
  const sent = s.rt.delivery.inbox(s.se('author').id).filter((/** @type {any} */ e) => e.message?.event?.action === 'left');
  assert.deepEqual([sent, s.rang], [[], []]);
});

test('accepted as its last reviewer left, then rejected before its author heard: it hears the request alone', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('perf', 'approve');
  await s.done();
  s.rt.sendMessage(s.t.id, { text: '@author hello' });
  await s.settle();
  s.rt.deleteSession(s.se('critic').id);
  assert.equal(reviewState(s.item()), 'accepted');
  await s.you('request_changes', [{ line: 3, text: 'Why?' }]);
  await s.done();
  assert.equal(s.told('left').length, 0);
});

test('3a.29 everyone left had approved: it’s accepted, and its author is woken to hear so', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('perf', 'approve');
  await s.done();
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.equal(reviewState(s.item()), 'accepted');
  const [told] = s.told('left');
  assert.match(
    formatMessage(told),
    /critic, which “plan” \(revision 1\) required, was removed from the conversation\. It’s accepted: perf approved revision 1\./,
  );
  await s.done();
});

test('3a.30 the author is removed, from a topic thread’s review too: it waits on nobody, takes no review, and is dismissed', async () => {
  const s = room({ shown: false });
  const root = s.rt.threads.addItem(s.t.id, { kind: 'user', text: 'Draft it in a thread.' });
  const { threadId } = s.rt.startTopic(s.t.id, root.id);
  const shown = s.rt
    .toolsFor(s.se('author').id, /** @type {any} */ ({ threadId, reviewed: [] }))
    .show_block({ block: { ...block(), required: ['critic', 'you'] } });
  assert.equal(shown.ok, true, shown.message);
  const item = () => s.store.items(threadId).find((/** @type {any} */ i) => i.kind === 'block');
  await s.settle();
  s.rt.deleteSession(s.se('author').id);
  await s.settle();
  assert.deepEqual([item().deletedAgent, waitsOn(item())], [true, null]);
  await assert.rejects(async () => s.rt.act(threadId, item().id, 'submit', { verdict: 'approve', comments: [] }), /isn’t in this conversation any more/);
  await s.rt.act(threadId, item().id, 'dismiss', {});
  assert.equal(item().closed.by, 'person');
  await s.done();
});
const block = () => ({ id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', format: 'markdown', content: 'One.\nTwo.' });

test('3a.31 a new agent that takes a removed one’s handle has no verdict on the review, and isn’t required', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('critic', 'approve');
  const was = s.who('critic');
  s.rt.deletePersona(was);
  const { id } = s.rt.createPersona({ handle: 'critic' });
  joinConversation(s.rt, s.t.id, id, {});
  await s.settle();
  assert.deepEqual([names(s), standing(s.item(), id)], [['perf'], null]);
  await s.done();
});

test('3a.32 the person asks for changes on a review that names only agents: they’re required from then on', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.you('request_changes', WHY);
  assert.deepEqual([names(s), reviewState(s.item())], [['critic', 'you'], 'rejected']);
  await s.settle();
  await s.done();
  await s.revise();
  await s.settle();
  await s.review('critic', 'approve');
  assert.deepEqual([reviewState(s.item()), waitsOn(s.item())], ['review', 'person'], 'an agent’s approval of the next revision isn’t enough');
  await s.done();
});

test('3a.36e an approval settles only the comments its page showed as addressed, with the words it showed', async () => {
  const s = room();
  await s.you('request_changes', [...WHY, { line: 4, text: 'For how long?' }, { line: 5, text: 'Say more.' }]);
  await s.done();
  await s.address((x) => x.id !== 'you-1-2');
  const shown = s
    .item()
    .block.threads.filter((/** @type {any} */ x) => x.status === 'addressed')
    .map((/** @type {any} */ x) => ({ id: x.id, comments: x.comments.length }));
  // After the page drew them: the author addresses another, and adds words to one it had addressed.
  await s.address();
  await s.update({
    threads: s
      .item()
      .block.threads.map((/** @type {any} */ x) => (x.id === 'you-1-3' ? { ...x, comments: [...x.comments, { author: '@author', text: 'In fact, no.' }] } : x)),
  });
  await s.you('approve', [], { settles: shown });
  const statuses = () => Object.fromEntries(s.item().block.threads.map((/** @type {any} */ x) => [x.id, x.status]));
  assert.deepEqual(statuses(), { 'you-1-1': 'resolved', 'you-1-2': 'addressed', 'you-1-3': 'addressed' });
  assert.equal(reviewState(s.item()), 'accepted');
  await s.settle();
  const heard = s.told('submit').at(-1).event.values;
  assert.deepEqual([heard.resolved, heard.settles], [['you-1-1'], undefined], 'and its author hears only what was resolved');
  await s.done();
});

test('3a.36e a send from a page loaded before it said what it showed settles none', async () => {
  const s = room();
  await s.you('request_changes', WHY);
  await s.done();
  await s.address();
  await s.rt.act(s.t.id, s.item().id, 'submit', { verdict: 'approve', comments: [] });
  assert.equal(s.item().block.threads[0].status, 'addressed');
  await s.settle();
  await s.done();
});

test('an accepted review takes an outcome though no person answered it, and one still in review doesn’t', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  const outcome = () => s.tools('author').update_block({ block: { id: 'plan', outcome: 'Filed as #12.' } });
  assert.equal((await outcome()).ok, false);
  await s.review('critic', 'approve');
  assert.match((await outcome()).message, /Recorded the outcome on plan; it stays accepted\./);
  await s.done();
});
