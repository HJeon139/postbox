// What a temporary agent whose turn failed tells its parent and the person, and when it stays instead (#2548): its
// parent hears why, wherever it failed; a reply naming the person doesn’t hold it; a lost host link does, and alerts them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withQuota } from '../../server/harness-failure.mjs';
import { asked } from './child-asked.mjs';
import { childSession, sessionOf, setup, sleep, start, told, turnsOf, until, waits } from './child-room.mjs';

test('#2548 one whose failed turn asked the person something closes, and its parent hears', async () => {
  const { r, review } = asked(async (c) => {
    c.text('Look at this, @pat please.');
    throw new Error('The model isn’t available.');
  });
  r.store.emit('person', { id: 'pe_pat', username: 'pat', name: 'Pat', createdAt: Date.now() });
  await review();
  await until(() => turnsOf(r, 'child').length && !r.rt.turns.has(childSession(r).id), 'its turn to end');
  const ask = () => r.store.items(r.child().child.topicId).find((/** @type {any} */ i) => i.asks);
  assert.ok(ask(), 'its reply asks the person');
  await r.gone();
  assert.equal(r.line().state, 'failed');
  await until(() => r.results().length === 1, 'its parent to hear');
  assert.match(r.results()[0], /failed before it finished the task you gave it/);
  assert.ok(!told(r).length, 'its parent isn’t told it goes on by itself');
});

test('#2548 one that loses its host’s link as its turn fails stays, and the person hears', async () => {
  const { r, review, alerts } = asked(async () => {
    // As server/remote/turns-end.mjs does when a host’s link gives up mid-turn: it’s attached again once the host is back.
    r.rt.running.awaitAttach(childSession(r).id, 'h1');
    throw new Error('The link to the host was lost.');
  });
  await review();
  await waits(r);
  assert.deepEqual(alerts, [`@${childSession(r).handle}’s reply failed`], 'the person is told, as for any agent');
  r.rt.running.attached(childSession(r).id);
});

test('#2548 one that failed in its parent’s thread, answering a review, tells its parent why', async () => {
  const { r, review } = asked(async (c) => c.text('Started.'));
  r.play.child.push(async () => {
    throw new Error('The model isn’t available.');
  });
  await review();
  await r.gone();
  assert.equal(r.line().state, 'failed');
  const failed = r.store.items(r.t.id).find((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed');
  assert.ok(failed, 'its failed reply is in its parent’s thread');
  await until(() => r.results().length === 1, 'its parent to hear');
  assert.match(r.results()[0], /failed before it finished the task you gave it \(The model isn’t available\.\)/);
});

/** What its parent, on the same quota and out too, holds as results in its inbox. @param {any} r */
const inboxResults = (r) => r.rt.delivery.inbox(sessionOf(r, 'planner').id).filter((/** @type {any} */ e) => e.source === 'result');

test('#2548 one whose reply named the person, then ran out of a quota with no reset time, closes and its parent hears', async () => {
  const { r, review } = asked(async (c) => {
    c.text('Look at this, @pat please.');
    throw withQuota(new Error('Out of quota.'), {});
  });
  r.store.emit('person', { id: 'pe_pat', username: 'pat', name: 'Pat', createdAt: Date.now() });
  await review();
  await r.gone();
  assert.equal(r.line().state, 'failed');
  await until(() => inboxResults(r).length === 1, 'its parent to hear');
  assert.match(inboxResults(r)[0].text, /failed before it finished the task you gave it \(.*Out of quota\.\)/);
});

test('#2548 one whose review turn in its parent’s thread ran out of a quota with no reset time tells its parent why', async () => {
  const { r, review } = asked(async (c) => c.text('Started.'));
  r.play.child.push(async () => {
    throw withQuota(new Error('Out of quota.'), {});
  });
  await review();
  await r.gone();
  assert.equal(r.line().state, 'failed');
  await until(() => inboxResults(r).length === 1, 'its parent to hear');
  assert.match(inboxResults(r)[0].text, /failed before it finished the task you gave it \(.*Out of quota\.\)/);
});

test('#2548 one that fails while a temporary agent of its own is at work stays, and the person hears', async () => {
  const r = setup();
  /** @type {() => void} */
  let release = () => {};
  r.play.child.push(
    async (c) => {
      const said = await c.tools.start_agent({ task: 'Read b.txt' });
      assert.equal(said.ok, true, JSON.stringify(said));
      throw new Error('The model isn’t available.');
    },
    async (c) => {
      await new Promise((go) => {
        release = () => go(undefined);
      });
      c.text('Read it.');
    },
  );
  const alerts = [];
  r.store.subscribe((/** @type {any} */ ev) => ev.type === 'notify' && / reply failed$/.test(ev.data.title) && alerts.push(ev.data.title));
  start(r);
  const kids = () => Object.values(r.store.state.personas).filter((/** @type {any} */ p) => p.child);
  await until(() => kids().length === 2 && turnsOf(r, 'child').length === 2, 'its own temporary agent at work');
  const first = /** @type {any} */ (kids().find((/** @type {any} */ p) => p.child.by === sessionOf(r, 'planner').id));
  await until(() => sessionOf(r, first.handle)?.state === 'failed', 'its turn to fail');
  await sleep(60);
  assert.ok(r.store.state.personas[first.id], 'it stays while its own agent works');
  assert.deepEqual(alerts, [`@${first.handle}’s reply failed`], 'the person is told, as nothing closes it now');
  release();
  await until(() => !kids().length, 'both to leave');
  // Its own agent’s result, which it never read, comes to its parent too (unread-left.mjs, #2553).
  const failed = () => r.results().filter((/** @type {string} */ s) => /failed before it finished/.test(s));
  await until(() => failed().length, 'its parent to hear');
  await sleep(60);
  assert.equal(failed().length, 1, 'once');
  assert.match(failed()[0], /failed before it finished the task you gave it \(The model isn’t available\.\)/);
});
