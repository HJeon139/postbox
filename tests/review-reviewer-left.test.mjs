// A review whose last required agent left (#2545, designs/review-state.md, “Naming them”, row 3a.28): it goes back to its
// author, who hears which agent left so it can name another, or, with its author gone too, to the agent that started the
// author. The person isn’t asked.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { closeChild } from '../server/child-close.mjs';
import { requiredOf, reviewState, waitsOn } from '../shared/review-states.mjs';
import { failOnce, ledRoom, startedBy } from './review-left-fixture.mjs';
import { room } from './review-required-fixture.mjs';

const names = (/** @type {any} */ s) => requiredOf(s.item()).map((r) => r.handle ?? r.who);

test('3a.28 the only required agent leaves: the review goes back to its author, who hears who left, and the person isn’t asked (#2545)', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.deepEqual([waitsOn(s.item()), s.need(), s.rang], ['author', null, []]);
  assert.deepEqual(names(s), ['critic'], 'it stays on the list, as gone, so nobody is asked in its place');
  const [told] = s.told('left');
  assert.match(
    formatMessage(told),
    /critic, which “plan” \(revision 1\) required, left the conversation\. It waits on you\. critic left the conversation before approving this revision, so nobody is asked: to have it reviewed, withdraw this review and show it again, naming another reviewer/,
  );
  // Revised, it still asks nobody: only a new review names another reviewer.
  await s.end('author');
  const r = await s.revise();
  await s.settle();
  assert.deepEqual([waitsOn(s.item()), s.need(), s.rang], ['author', null, []]);
  assert.match(r.message, /critic left the conversation before approving this revision/);
  await s.done();
});

test('3a.28 its only required agent removed, an accepted review stays accepted and rings nobody; changed, it’s its author’s', async () => {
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

  // The agent that’s gone isn’t asked about the change, or waited on, and neither is the person.
  const r = await s.revise();
  await s.settle();
  assert.deepEqual([names(s), waitsOn(s.item()), s.need(), s.rang], [['critic'], 'author', null, []]);
  assert.match(r.message, /critic left the conversation before approving this revision/);
  await s.done();
});

test('the only required agent leaves after its author: the agent that started the author hears it, and the person isn’t asked (#2545)', async () => {
  const s = room({ required: ['critic'], handles: ['author', 'critic', 'lead'] });
  await s.settle();
  const author = s.se('author');
  const lead = s.se('lead');
  const persona = s.store.pending.persona(author.personaId);
  s.store.emit('persona', { ...persona, child: { by: lead.id } });
  // As a temporary agent closes: the conversation records who started it, then it goes (child-close.mjs).
  s.rt.threads.patch(s.t.id, (/** @type {any} */ t) => ({ closed: { ...t.closed, author: { by: 'lead' } } }));
  s.rt.deleteSession(author.id);
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  const turns = startedBy(s, 'lead').filter((x) => x.includes('nobody will review it'));
  assert.equal(turns.length, 1, 'the idle starter’s turn starts with it');
  assert.match(turns[0], /critic, which author’s review “plan” required, left the conversation, and author has left too, so nobody will review it\./);
  assert.deepEqual([waitsOn(s.item()), s.rang], [null, []]);
  await s.done();
});

test('the only required agent leaves before its author: when the author leaves, the agent that started it hears it (#2545)', async () => {
  const s = room({ required: ['critic'], handles: ['author', 'critic', 'lead'] });
  await s.settle();
  const author = s.se('author');
  const lead = s.se('lead');
  const persona = s.store.pending.persona(author.personaId);
  s.store.emit('persona', { ...persona, child: { by: lead.id } });
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.deepEqual([waitsOn(s.item()), s.told('left').length, startedBy(s, 'lead').length], ['author', 1, 0]);
  // A temporary author ends its turn without showing the review again, so it closes (child-close.mjs).
  await s.end('author');
  await s.settle();
  assert.equal(s.se('author'), undefined);
  await s.end('lead'); // its turn with the author’s result
  const turns = startedBy(s, 'lead').filter((x) => x.includes('nobody will review it'));
  assert.equal(turns.length, 1, 'the idle starter’s turn starts with it');
  assert.match(turns[0], /critic, which author’s review “plan” required, left the conversation, and author has left too, so nobody will review it\./);
  assert.deepEqual(s.rang, []);
  await s.done();
});

test('3a.28 the only required agent asks for changes, then leaves: it stays rejected, waits on its author, who is told (#2545)', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'request_changes', [{ line: 3, text: 'Why first?' }]);
  await s.settle();
  await s.end('author');
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.deepEqual([reviewState(s.item()), waitsOn(s.item()), s.need(), s.rang], ['rejected', 'author', null, []]);
  assert.deepEqual(names(s), ['critic']);
  assert.match(formatMessage(s.told('left')[0]), /critic, which “plan” \(revision 1\) required, left the conversation\. It’s rejected, and waits on you/);
  await s.done();
});

test('3a.28 the person asked for changes, then the only required agent leaves: it goes back to its author, and the person isn’t rung (#2545)', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  s.you('request_changes', [{ line: 3, text: 'Why first?' }]);
  await s.settle();
  await s.end('author');
  await s.address();
  await s.revise();
  await s.settle();
  await s.end('author');
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  // The person’s approval can’t accept it while critic’s is missing, so only a new review, its author’s, moves it on.
  assert.deepEqual([reviewState(s.item()), waitsOn(s.item()), s.need(), s.rang], ['review', 'author', null, []]);
  const told = formatMessage(s.told('left')[0]);
  assert.match(told, /critic, which “plan” \(revision 2\) required, left the conversation\. It waits on you\./);
  assert.doesNotMatch(told, /waits on the person/);
  assert.match(told, /critic left the conversation before approving this revision, so nobody is asked/);
  await s.done();
});

/** The person stops lead, and its temporary agents close with it; then the person writes to lead. @param {any} s @param {any} lead */
async function stopThenWrite(s, lead) {
  s.rt.requestStop(lead.id);
  for (let i = 0; i < 20 && s.se('author'); i++) await s.settle();
  assert.equal(s.se('author'), undefined, 'the author closed with lead');
  assert.deepEqual(startedBy(s, 'lead'), [], 'no turn starts for the agent the person just stopped');
  s.rt.delivery.send({ sessionId: lead.id, threadId: s.t.id, source: 'person', text: 'Go on.', message: { kind: 'message', text: 'Go on.' } });
  await s.settle();
  const turns = startedBy(s, 'lead');
  assert.equal(turns.length, 1);
  assert.equal(turns[0].split('so nobody will review it').length, 2, 'it reads the notice once');
  assert.match(turns[0], /critic, which author’s review “plan” required, left the conversation, and author has left too, so nobody will review it\./);
  assert.deepEqual(s.rang, []);
}

test('the person stops the agent that started the author, after its reviewer left: no turn starts, and its next turn reads the notice (#2545)', async () => {
  const { s, lead } = ledRoom();
  await s.settle();
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.equal(s.told('left').length, 1);
  await stopThenWrite(s, lead);
  await s.done();
});

test('the person stops the agent that started both the author and its reviewer: no turn starts, and its next turn reads the notice once (#2545)', async () => {
  const { s, lead } = ledRoom({ critic: true });
  await s.settle();
  await stopThenWrite(s, lead);
  await s.done();
});

test('the only required agent leaves while its author is closing: the agent that started the author hears it once (#2545)', async () => {
  const { s } = ledRoom();
  await s.settle();
  const author = s.se('author');
  const closing = closeChild(s.rt, author, s.store.pending.persona(author.personaId), 'ended');
  s.rt.deleteSession(s.se('critic').id);
  await closing;
  await s.settle();
  await s.end('lead'); // its turn with the author’s result, if that came first
  await s.settle();
  const turns = startedBy(s, 'lead').filter((x) => x.includes('nobody will review it'));
  assert.equal(turns.length, 1, 'one notice, not one from each departure');
  assert.deepEqual(s.rang, []);
  await s.done();
});

/** Removes an agent whose removal fails once partway, after its reviews are left, then again. @param {any} s @param {string} handle */
const removeTwice = (s, handle) => failOnce(s, handle)();

/** Who hears it, by the author’s case: the person’s lines, the starter’s notices, the author’s. */
const hearsIt = { 'a room member that was removed': [1, 0, 0], 'a temporary agent that ended': [0, 1, 0], 'still here': [0, 0, 1] };

for (const [author, once] of Object.entries(hearsIt))
  test(`the only required agent’s removal fails once, then is retried, its author ${author}: whoever hears it hears it once (#2545)`, async () => {
    const s = room({ required: ['critic'], handles: ['author', 'critic', 'lead'] }); // lead stays, so the room does
    await s.settle();
    await s.end('author');
    if (author.startsWith('a temporary')) {
      s.store.emit('persona', { ...s.store.pending.persona(s.se('author').personaId), child: { by: s.se('lead').id } });
      s.rt.threads.patch(s.t.id, (/** @type {any} */ t) => ({ closed: { ...t.closed, author: { by: 'lead' } } }));
    }
    if (!author.startsWith('still')) s.rt.deleteSession(s.se('author').id);
    await s.settle();
    removeTwice(s, 'critic');
    await s.settle();
    for (const handle of ['lead', 'author']) if (s.se(handle)) await s.end(handle); // a second notice would start a second turn
    await s.settle();
    const lines = s.store.pending.items(s.t.id).filter((/** @type {any} */ i) => i.kind === 'system' && /nobody will review it/.test(i.text ?? ''));
    const toLead = startedBy(s, 'lead').filter((x) => x.includes('nobody will review it'));
    const heard = [lines.length, toLead.length, s.told('left').length];
    assert.deepEqual(heard, once);
    assert.deepEqual(s.rang, []);
    await s.done();
  });

/** What has said nobody will review it: the person’s lines, and the starter’s turns, each ended so a second would start. @param {any} s */
async function toldNobody(s) {
  await s.settle();
  await s.end('lead');
  return [
    s.store.pending.items(s.t.id).filter((/** @type {any} */ i) => i.kind === 'system' && /nobody will review it/.test(i.text ?? '')).length,
    startedBy(s, 'lead').filter((x) => x.includes('nobody will review it')).length,
  ];
}

/** By its author, and whether the failed removal is retried: who hears it, the person’s lines and the starter’s turns. */
const cases = { 'a room member': [1, 0], 'a temporary agent': [0, 1], 'a temporary agent, and the removal is never retried,': [0, 0] };

for (const [author, after] of Object.entries(cases))
  test(`the only required agent’s removal fails, then its author, ${author} leaves: nobody hears it left while it’s still here (#2545)`, async () => {
    const s = room({ required: ['critic'], handles: ['author', 'critic', 'lead'] }); // lead stays, so the room does
    await s.settle();
    await s.end('author');
    const retry = failOnce(s, 'critic');
    await s.settle();
    if (author.includes('temporary')) {
      s.store.emit('persona', { ...s.store.pending.persona(s.se('author').personaId), child: { by: s.se('lead').id } });
      s.rt.threads.patch(s.t.id, (/** @type {any} */ t) => ({ closed: { ...t.closed, author: { by: 'lead' } } }));
    }
    s.rt.deleteSession(s.se('author').id);
    assert.ok(s.se('critic'), 'its removal failed, so it’s still here');
    assert.deepEqual(await toldNobody(s), [0, 0], 'before the retry');
    if (!author.includes('never')) retry();
    assert.deepEqual(await toldNobody(s), after, 'once it’s removed, once');
    assert.deepEqual(s.rang, []);
    await s.done();
  });

test('3a.29 a review its reviewer’s leaving accepts, whose removal fails once: its author is told once it’s removed, not before (#2545)', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('perf', 'approve');
  await s.done();
  const retry = failOnce(s, 'critic');
  await s.settle();
  assert.deepEqual([reviewState(s.item()), s.told('left').length], ['accepted', 0]);
  retry();
  await s.settle();
  assert.deepEqual([reviewState(s.item()), s.told('left').length, s.rang], ['accepted', 1, []]);
  await s.done();
});
