// #2215: nothing the person did in a review is lost or undone unseen: an answer is read once every send of it is, what
// they said survives a Stop, their resolve reaches the author by whatever turn starts next, and a status they set
// stands until something newer changes it, the author's update never being that while it hasn't read it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { sendEntryNow } from '../server/entry-queue.mjs';
import { draft, setup } from './review-answer-fixture.mjs';
import * as held from './stop-reply-fixture.mjs';

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** A room with critic’s thread on line 3, where @researcher can be kept busy. */
async function room() {
  /** @type {(() => void)[]} */
  const gates = [];
  let hold = false;
  const s = setup(async () => {
    if (!hold) return;
    hold = false;
    await new Promise((r) => gates.push(() => r(undefined)));
  });
  s.rt.toolsFor(s.theirs.id).review_block({ blockId: 'plan', comments: [{ line: 3, text: 'Why first?' }] });
  await s.settle();
  return {
    ...s,
    threads: () => s.item().block.threads,
    busy: async () => {
      hold = true;
      s.rt.sendMessage(s.t.id, { text: '@researcher go' });
      for (let i = 0; i < 200 && !gates.length; i++) await sleep(5);
    },
    release: async () => {
      for (const go of gates.splice(0)) go();
      await s.settle();
    },
    status: (/** @type {string} */ threadId, /** @type {string} */ status) => s.rt.act(s.t.id, s.item().id, '@status', { threadId, status }),
    send: (/** @type {any[]} */ comments, verdict = 'comment') => s.rt.act(s.t.id, s.item().id, 'submit', { verdict, comments }, s.item().revision ?? 1),
    update: (/** @type {any} */ block) =>
      s.rt.toolsFor(s.mine.id).update_block({ block: { ...draft, content: s.item().block.content, threads: s.item().block.threads, ...block } }),
    said: () => s.heard.filter((h) => h.handle === 'researcher').map((h) => formatMessage(h.message).split('\n\n[Postbox] Background')[0]),
  };
}

test('#2215 a turn that takes one send leaves the answer unread while a later send waits', async () => {
  /** @type {any} */
  let s;
  /** @type {any[]} */
  const at = [];
  let first = true;
  /** @type {() => void} */
  let release = () => {};
  s = setup(async (m) => {
    if (first) {
      first = false;
      await new Promise((r) => (release = () => r(undefined)));
    } else if (m.kind === 'event' && !m.event.from) {
      const r = s.rt.toolsFor(s.mine.id).update_block({ block: { ...draft, content: '# Plan\n\nNew text.', threads: s.item().block.threads } });
      at.push({ heard: m.event.values.comments.map((/** @type {any} */ c) => c.text), ok: r.ok, message: r.message });
    }
  });
  s.rt.sendMessage(s.t.id, { text: '@researcher go' });
  for (let i = 0; i < 200 && first; i++) await sleep(5);
  const send = (/** @type {any} */ values) => s.rt.act(s.t.id, s.item().id, 'submit', values, 1);
  send({ verdict: 'comment', comments: [{ line: 3, text: 'A.' }] });
  // Something else between them, so one turn doesn’t take both.
  s.rt.toolsFor(s.theirs.id).review_block({ blockId: 'plan', comments: [{ line: 4, text: 'Hm.' }] });
  send({ verdict: 'approve', comments: [{ line: 1, text: 'B: ship it, but never drop line 3.' }] });
  release();
  await s.settle();
  await sleep(20);
  assert.deepEqual([at[0].heard, at[0].ok], [['A.'], false], 'an update over B, unread, is refused');
  assert.match(at[0].message, /B: ship it, but never drop line 3\./);
  assert.doesNotMatch(at[0].message, /“A\.”|: A\./, 'A, which this turn has, isn’t given twice');
  assert.equal(s.item().answer.values.verdict, 'approve');
});

test('#2215 with a commit held, an answer is read in the turn that brings it', async () => {
  const h = await held.heldStore();
  /** @type {(() => void) | null} */
  let go = null;
  const f = await held.setup(async () => {
    await new Promise((r) => (go = () => r(undefined)));
  }, h.store);
  const tools = f.rt.toolsFor(f.se.id);
  assert.equal(tools.show_block({ block: draft }).ok, true);
  const it = () => f.rt.store.pending.items(f.t.id).find((/** @type {any} */ i) => i.block?.id === 'plan');
  await h.store.flush();
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  f.rt.act(f.t.id, it().id, 'submit', { verdict: 'request_changes', comments: [{ line: 3, text: 'Cut this.' }] }, 1);
  h.release();
  await commit;
  await h.store.flush();
  await held.until(() => go, 'the answer’s turn');
  assert.equal(it().answer.read, true);
  assert.equal(tools.update_block({ block: { ...draft, content: '# Plan', threads: it().block.threads } }).ok, true);
  /** @type {any} */ (go)();
  await sleep(20);
  await h.store.close();
});

test('#2215 a status the person set stands only until something newer changes it: their own reply, or a reviewer’s', async () => {
  for (const who of ['the person', 'critic']) {
    const s = await room();
    await s.busy();
    s.status('critic-1', 'resolved');
    const reply = { threadId: 'critic-1', text: 'Wait, it is not done.' };
    if (who === 'critic') {
      // In #2216 a reviewer’s reply reopens it as well; here it leaves it, and its starter can’t settle it yet.
      assert.equal(s.rt.toolsFor(s.theirs.id).review_block({ blockId: 'plan', comments: [reply] }).ok, true);
    } else s.send([reply]);
    const stands = s.threads()[0].status;
    if (who === 'the person') assert.equal(s.update({}).ok, false, 'the author hasn’t read the reply: refused once, with it');
    const r = s.update({ title: 'Renamed' });
    assert.equal(r.ok, true, r.message);
    assert.equal(s.threads()[0].status, stands, who);
    if (stands === 'open') assert.doesNotMatch(r.message, /The person set/);
    await s.release();
  }
});

test('#2215 a thread the person just reopened isn’t dropped by an update that hasn’t read it', async () => {
  const s = await room();
  const own = { id: 'own-1', status: 'resolved', line: 4, comments: [{ author: '@researcher', text: 'Note.' }] };
  assert.equal(s.update({ threads: [...s.threads(), own] }).ok, true);
  await s.busy();
  s.status('own-1', 'open');
  const r = s.update({ threads: s.threads().filter((/** @type {any} */ t) => t.id !== 'own-1') });
  assert.equal(r.ok, true, r.message);
  assert.equal(s.threads().find((/** @type {any} */ t) => t.id === 'own-1')?.status, 'open');
  assert.match(r.message, /The person set own-1 \(reopened\), which you haven’t read yet/);
  await s.release();
  // Once it has, with its next turn, the thread is its own to drop.
  s.rt.sendMessage(s.t.id, { text: '@researcher carry on' });
  await s.settle();
  assert.equal(s.update({ threads: s.threads().filter((/** @type {any} */ t) => t.id !== 'own-1') }).ok, true);
  assert.equal(s.threads().length, 1);
});

test('#2215 nor is one whose text a revision took meanwhile', async () => {
  const s = await room();
  const own = { id: 'own-1', status: 'resolved', line: 4, comments: [{ author: '@researcher', text: 'Note.' }] };
  assert.equal(s.update({ threads: [...s.threads(), own] }).ok, true);
  await s.busy();
  s.status('own-1', 'open');
  assert.equal(s.update({ content: '# Plan\n\nWe index first.' }).ok, true);
  assert.equal(s.update({ title: 'Renamed', threads: s.threads().filter((/** @type {any} */ t) => t.id !== 'own-1') }).ok, true);
  assert.equal(s.threads().find((/** @type {any} */ t) => t.id === 'own-1')?.status, 'outdated');
  await s.release();
});

test('#2215 a Stop loses nothing the person did in a review: each send, a correction and a resolve reach the author', async () => {
  const s = await room();
  await s.busy();
  s.send([{ line: 3, text: 'First send.' }], 'request_changes');
  s.status('critic-1', 'resolved');
  s.send([{ line: 4, text: 'Second send.' }]);
  s.rt.act(s.t.id, s.item().id, '@correct', { threadId: 'you-1-2', text: 'Second send, put right.' });
  s.rt.stop(s.mine.id, { by: 'you' });
  await s.release();
  s.rt.sendMessage(s.t.id, { text: '@researcher carry on' });
  await s.settle();
  const said = s.said().join('\n');
  for (const what of [/First send\./, /Second send\./, /Second send, put right\./, /The person resolved critic-1 on your review/]) assert.match(said, what);
  assert.equal(s.rt.delivery.waiting(s.mine.id).length, 0);
});

test('#2215 the person’s resolve rides a turn Send now starts, and waits behind a slash command’s', async () => {
  for (const slash of [false, true]) {
    const s = await room();
    await s.busy();
    s.status('critic-1', 'resolved');
    const before = s.said().length;
    const message = slash ? { message: { kind: 'user', text: '/compact', slash: true } } : {};
    if (slash) s.rt.delivery.send({ sessionId: s.mine.id, threadId: s.t.id, source: 'person', from: 'you', text: '/compact', ...message });
    else s.rt.sendMessage(s.t.id, { text: '@researcher urgent' });
    const entry = s.rt.delivery.waiting(s.mine.id).find((/** @type {any} */ e) => e.source === 'person');
    sendEntryNow(s.rt, s.t.id, entry.id);
    await s.release();
    const turn = s.said()[before];
    assert.match(turn, slash ? /\/compact/ : /urgent/);
    assert.equal(/The person resolved critic-1/.test(turn), !slash, turn);
  }
});

test('#2215 a resolve or reopen taken by a turn that hasn’t started, as Send now’s can wait behind another, is still unread', async () => {
  const s = await room();
  s.rt.toolsFor(s.theirs.id).review_block({ blockId: 'plan', comments: [{ line: 4, text: 'And last?' }] });
  s.status('critic-2', 'resolved');
  await s.settle();
  await s.busy();
  s.status('critic-1', 'resolved');
  s.status('critic-2', 'open');
  s.rt.sendMessage(s.t.id, { text: '@researcher urgent' });
  const entry = s.rt.delivery.waiting(s.mine.id).find((/** @type {any} */ e) => e.source === 'person');
  // As Send now takes it, with its notices, for a turn held behind the live one.
  const [, notice] = s.rt.delivery.takeOne(s.mine.id, entry.id, 'turn_held');
  assert.equal(notice.about.threadId, 'critic-1');
  const turned = s.threads().map((/** @type {any} */ t) => ({ ...t, status: t.id === 'critic-1' ? 'open' : 'resolved' }));
  const r = s.update({ threads: turned });
  assert.deepEqual(
    s.threads().map((/** @type {any} */ t) => t.status),
    ['resolved', 'open'],
    r.message,
  );
  assert.match(r.message, /critic-2 \(reopened\).*which you haven’t read yet/);
  // Past once the person replies, as for one that waits.
  s.send([{ threadId: 'critic-1', text: 'No, wait.' }]);
  assert.equal(s.rt.delivery.inbox(s.mine.id).find((/** @type {any} */ e) => e.id === notice.id).about.past, true);
  s.rt.delivery.untake(s.mine.id, 'turn_held');
  await s.release();
});

test('#2215 a reopen the live turn carried is read, so the author may settle the thread in that turn', async () => {
  const s = await room();
  s.status('critic-1', 'resolved');
  s.status('critic-1', 'open');
  await s.busy();
  const r = s.update({ threads: s.threads().map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })) });
  assert.notEqual(s.threads()[0].status, 'open', r.message);
  assert.doesNotMatch(r.message, /haven’t read/);
  await s.release();
});

test('#2215 a status the person set, overtaken by their reply, stays overtaken though the thread comes to read it again', async () => {
  const s = await room();
  const own = { id: 'own-1', status: 'open', line: 4, comments: [{ author: '@researcher', text: 'Note.' }] };
  assert.equal(s.update({ threads: [...s.threads(), own] }).ok, true);
  await s.busy();
  s.status('own-1', 'resolved');
  s.send([{ threadId: 'own-1', text: 'No, wait.' }]);
  assert.equal(s.update({}).ok, false, 'it reads the reply, and not yet that they had resolved it');
  // Its author resolves its own thread, as the person first had, and opens it again: both are its to do.
  const own1 = (/** @type {string} */ status) => s.threads().map((/** @type {any} */ t) => (t.id === 'own-1' ? { ...t, status } : t));
  assert.equal(s.update({ threads: own1('resolved') }).ok, true);
  const r = s.update({ threads: own1('open') });
  assert.equal(s.threads().find((/** @type {any} */ t) => t.id === 'own-1').status, 'open', r.message);
  await s.release();
});
