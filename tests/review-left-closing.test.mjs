// A review whose last required agent leaves while the agents around it are closing (#2545): a Stop waits for a close
// already under way, an author whose close fails hears it itself, and a starter that won’t have a next turn hands the
// notice up, to the person last. An agent the person just stopped reads it at its next turn rather than being woken.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeChild } from '../server/child-close.mjs';
import { waitsOn } from '../shared/review-states.mjs';
import { gone, holdExit, ledRoom, startedBy } from './review-left-fixture.mjs';
import { room } from './review-required-fixture.mjs';

test('the person stops the starter while its reviewer’s close is under way: the Stop waits for it, so no turn starts, and the next turn reads the notice once (#2545)', async () => {
  const { s, lead } = ledRoom({ critic: true });
  await s.settle();
  const critic = s.se('critic');
  const release = holdExit(s, 'critic');
  const closing = closeChild(s.rt, critic, s.store.pending.persona(critic.personaId), 'quiet');
  s.rt.requestStop(lead.id);
  await gone(s, 'author');
  release();
  await closing;
  await gone(s, 'critic');
  await s.settle();
  assert.deepEqual(startedBy(s, 'lead'), [], 'no turn starts for the agent the person just stopped');
  assert.equal(s.rt.delivery.stopping.has(lead.id), false, 'its mark is cleared once every close has ended');
  s.rt.delivery.send({ sessionId: lead.id, threadId: s.t.id, source: 'person', text: 'Go on.', message: { kind: 'message', text: 'Go on.' } });
  await s.settle();
  const turns = startedBy(s, 'lead');
  assert.equal(turns.length, 1);
  assert.equal(turns[0].split('so nobody will review it').length, 2, 'it reads the notice once');
  assert.deepEqual(s.rang, []);
  await s.done();
});

test('the reviewer leaves while its author is closing, and the author’s close fails: the author stays and hears its reviewer left (#2545)', async () => {
  const { s, lead } = ledRoom({ critic: true });
  await s.settle();
  const author = s.se('author');
  const release = holdExit(s, 'author');
  const { remote } = s.rt;
  const drop = remote.dropJobs.bind(remote);
  remote.dropJobs = (/** @type {string[]} */ ids) => {
    if (ids.includes(author.id)) throw new Error('injected');
    return drop(ids);
  };
  const error = console.error;
  console.error = () => {};
  try {
    s.rt.requestStop(lead.id);
    await gone(s, 'critic');
    release();
    for (let i = 0; i < 20 && s.rt.delivery.leaving.has(author.id); i++) await s.settle();
    await s.settle();
  } finally {
    console.error = error;
  }
  assert.ok(s.se('author'), 'its close failed, so it stays');
  assert.deepEqual([s.rt.delivery.leaving.has(author.id), s.rt.delivery.stopping.has(lead.id)], [false, false]);
  assert.equal(waitsOn(s.item()), 'author');
  assert.equal(s.told('left').length, 1, 'the author hears its reviewer left');
  assert.deepEqual(s.rang, []);
  await s.done();
});

test('the reviewer leaves while the author’s starter is itself closing: the agent that started the starter hears it (#2545)', async () => {
  const s = room({ required: ['critic'], handles: ['author', 'critic', 'lead', 'boss'] });
  const childOf = (/** @type {string} */ handle, /** @type {string} */ by) =>
    s.store.emit('persona', { ...s.store.pending.persona(s.se(handle).personaId), child: { by: s.se(by).id } });
  childOf('lead', 'boss');
  childOf('author', 'lead');
  await s.settle();
  // The author has gone, as a temporary agent closes: the conversation records who started it.
  s.rt.threads.patch(s.t.id, (/** @type {any} */ t) => ({ closed: { ...t.closed, author: { by: 'lead' } } }));
  const lead = s.se('lead');
  s.rt.deleteSession(s.se('author').id);
  // lead had only waited for the author, so it closes now too (child-close.mjs, settleChild); the reviewer leaves meanwhile.
  for (let i = 0; i < 20 && !s.rt.delivery.leaving.has(lead.id); i++) await Promise.resolve();
  assert.equal(s.rt.delivery.leaving.has(lead.id), true, 'lead is closing');
  s.rt.deleteSession(s.se('critic').id);
  await gone(s, 'lead');
  await s.end('boss'); // its turn with lead’s result, if that came first
  await s.settle();
  const turns = startedBy(s, 'boss').filter((x) => x.includes('nobody will review it'));
  assert.equal(turns.length, 1, 'the agent that started lead hears it, once');
  assert.match(turns[0], /critic, which author’s review “plan” required, left the conversation, and author and lead have left too, so nobody will review it\./);
  assert.deepEqual(s.rang, []);
  await s.done();
});

test('the person removes the agent that started the author, after its reviewer left: the person reads that nobody will review it (#2545)', async () => {
  const s = room({ required: ['critic'], handles: ['author', 'critic', 'lead', 'perf'] }); // perf stays, so the room does
  const lead = s.se('lead');
  s.store.emit('persona', { ...s.store.pending.persona(s.se('author').personaId), child: { by: lead.id, parent: lead.personaId } });
  await s.settle();
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  s.rt.deleteSession(lead.id);
  await gone(s, 'author');
  await s.settle();
  const lines = s.store.pending.items(s.t.id).filter((/** @type {any} */ i) => i.kind === 'system' && /nobody will review it/.test(i.text ?? ''));
  assert.equal(lines.length, 1);
  assert.match(
    lines[0].text,
    /critic, which author’s review “plan” required, left the conversation, and author and lead have left too, so nobody will review it\./,
  );
  assert.deepEqual(s.rang, []);
  await s.done();
});

test('the person stops an author whose temporary reviewer closes with it: no turn starts, and its next turn reads that the reviewer left (#2545)', async () => {
  const s = room({ required: ['critic'] });
  const author = s.se('author');
  s.store.emit('persona', { ...s.store.pending.persona(s.se('critic').personaId), child: { by: author.id, parent: author.personaId } });
  await s.settle();
  await s.end('author');
  const before = startedBy(s, 'author').length;
  s.rt.requestStop(author.id);
  await gone(s, 'critic');
  await s.settle();
  assert.equal(startedBy(s, 'author').length, before, 'no turn starts for the author the person just stopped');
  s.rt.delivery.send({ sessionId: author.id, threadId: s.t.id, source: 'person', text: 'Go on.', message: { kind: 'message', text: 'Go on.' } });
  await s.settle();
  const turns = startedBy(s, 'author').slice(before);
  assert.equal(turns.length, 1);
  assert.match(turns[0], /critic, which “plan” \(revision 1\) required, left the conversation\. It waits on you\./);
  assert.deepEqual([waitsOn(s.item()), s.rang], ['author', []]);
  await s.done();
});

test('the reviewer leaves after its author and the author’s starter have both closed: the agent that started the starter hears it, once (#2545)', async () => {
  const s = room({ required: ['critic'], handles: ['author', 'critic', 'lead', 'boss'] });
  const childOf = (/** @type {string} */ handle, /** @type {string} */ by) =>
    s.store.emit('persona', { ...s.store.pending.persona(s.se(handle).personaId), child: { by: s.se(by).id } });
  childOf('lead', 'boss');
  childOf('author', 'lead');
  await s.settle();
  // Both have gone, as temporary agents close: the conversation records who started each.
  s.rt.threads.patch(s.t.id, (/** @type {any} */ t) => ({ closed: { ...t.closed, author: { by: 'lead' }, lead: { by: 'boss' } } }));
  s.rt.deleteSession(s.se('author').id);
  await gone(s, 'author');
  s.rt.deleteSession(s.se('lead').id);
  await gone(s, 'lead');
  await s.settle();
  await s.end('boss'); // its turn with lead’s result, if that came first
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  const turns = startedBy(s, 'boss').filter((x) => x.includes('nobody will review it'));
  assert.equal(turns.length, 1, 'the agent that started lead hears it, once');
  assert.match(turns[0], /critic, which author’s review “plan” required, left the conversation, and author and lead have left too, so nobody will review it\./);
  assert.equal(nobodyLines(s).length, 0, 'an agent heard it, so the person isn’t told');
  assert.deepEqual(s.rang, []);
  await s.done();
});

/** The lines for the person that nobody will review a review. @param {any} s */
const nobodyLines = (s) => s.store.pending.items(s.t.id).filter((/** @type {any} */ i) => i.kind === 'system' && /nobody will review it/.test(i.text ?? ''));

for (const first of ['author', 'critic'])
  test(`an author that no agent started is removed, ${first === 'author' ? 'then' : 'after'} its only reviewer: the person reads that nobody will review it (#2545)`, async () => {
    const s = room({ required: ['critic'], handles: ['author', 'critic', 'perf'] }); // perf stays, so the room does
    await s.settle();
    await s.end('author');
    for (const handle of first === 'author' ? ['author', 'critic'] : ['critic', 'author']) {
      s.rt.deleteSession(s.se(handle).id);
      await gone(s, handle);
      await s.settle();
    }
    const lines = nobodyLines(s);
    assert.equal(lines.length, 1);
    assert.match(
      lines[0].text,
      /critic, which author’s review “plan” required, left the conversation, and author has left too, so nobody will review it\. If what it shows still needs a review, ask an agent to show it again/,
    );
    assert.deepEqual(s.rang, []);
    await s.done();
  });

test('a temporary author whose close fails after its reviewer left stays, its review waits on it, and the retry tells its starter once (#2545)', async () => {
  const { s } = ledRoom();
  await s.settle();
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  const author = s.se('author');
  const { remote } = s.rt;
  const drop = remote.dropJobs.bind(remote);
  let calls = 0;
  remote.dropJobs = (/** @type {string[]} */ ids) => {
    if (ids.includes(author.id) && ++calls === 2) throw new Error('injected'); // the close’s own drop passes; the removal’s fails
    return drop(ids);
  };
  const error = console.error;
  console.error = () => {};
  try {
    await closeChild(s.rt, author, s.store.pending.persona(author.personaId), 'ended');
  } finally {
    console.error = error;
  }
  await s.settle();
  assert.ok(s.se('author'), 'its close failed, so it stays');
  assert.equal(waitsOn(s.item()), 'author', 'its review still waits on it');
  const told = () => startedBy(s, 'lead').filter((x) => x.includes('nobody will review it')).length;
  assert.equal(told(), 0, 'its starter isn’t told while it stays');
  await closeChild(s.rt, author, s.store.pending.persona(author.personaId), 'ended');
  await gone(s, 'author');
  await s.end('lead'); // its turn with the author’s result, if that came first
  await s.settle();
  assert.equal(told(), 1, 'the retry tells its starter, once');
  assert.deepEqual(s.rang, []);
  await s.done();
});

for (const close of ['done', 'failed'])
  test(`the person presses Stop twice while the author’s close is held, and it’s ${close}: the mark stays until it ends, and the notice wakes no one (#2545)`, async () => {
    const { s, lead } = ledRoom({ critic: true });
    await s.settle();
    const author = s.se('author');
    const release = holdExit(s, 'author');
    const { remote } = s.rt;
    const drop = remote.dropJobs.bind(remote);
    remote.dropJobs = (/** @type {string[]} */ ids) => {
      if (close === 'failed' && ids.includes(author.id)) throw new Error('injected');
      return drop(ids);
    };
    const error = console.error;
    console.error = () => {};
    try {
      s.rt.requestStop(lead.id);
      await gone(s, 'critic');
      s.rt.requestStop(lead.id);
      await s.settle();
      assert.equal(s.rt.delivery.stopping.has(lead.id), true, 'the mark stays while the author’s close is held');
      release();
      for (let i = 0; i < 20 && s.rt.delivery.leaving.has(author.id); i++) await s.settle();
      await s.settle();
    } finally {
      console.error = error;
    }
    assert.equal(!!s.se('author'), close === 'failed');
    assert.equal(s.rt.delivery.stopping.has(lead.id), false, 'the mark clears once the close ends');
    assert.deepEqual(startedBy(s, 'lead'), [], 'no turn starts for the agent the person stopped');
    assert.deepEqual(s.rang, []);
    await s.done();
  });
