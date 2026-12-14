// Every need leads to something the page draws (#2294, designs/architecture/remote-hosts.md, “Every card has a button”).
// A host’s turn can be lost, replayed, interrupted, stopped for a sign-in, moved, retried or dismissed, and each changes
// the reply a need may name. `watched` checks the rule after every event the store writes, through each of those
// states, for a turn another agent woke and for one the person started.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dismissFailed } from '../server/card-needs.mjs';
import { replacedReply } from '../shared/marked-items.mjs';
import { needsYouNow } from '../shared/needs.mjs';
import * as arrange from './arrange.mjs';
import { fixtureLines } from './fake-daemon.mjs';
import { messageOf, rig, settled, signInLines, starts, until } from './remote-turns-helpers.mjs';
import { back, items, lose, need, QUESTION, reads, STARTS } from './remote-turns-lost-fixture.mjs';

/**
 * A rig whose needs are checked after each event, once what was written with it is in: each counted need’s item exists,
 * and the page draws it. `broken` lists those that don’t; `seen`, each need that was checked.
 * @param {any} [o]
 */
function watched(o) {
  const r = rig(o);
  /** @type {string[]} */
  const broken = [];
  const seen = new Set();
  const check = () => {
    for (const se of Object.values(r.store.state.sessions)) {
      if (!needsYouNow(se)) continue;
      const it = r.store.item(se.needs.threadId ?? se.threadId, se.needs.itemId);
      seen.add(`${se.needs.kind} ${it?.remote?.state ?? it?.status ?? it?.kind}`);
      if (!it || replacedReply(it)) broken.push(`@${se.handle}’s ${se.needs.kind} need names ${it ? 'a replaced reply' : 'no item'}`);
    }
  };
  r.store.subscribe(() => queueMicrotask(check));
  return { ...r, broken, seen };
}

/** The resume Postbox starts by itself, running on the host. @param {any} r @param {number} n  which start it is */
async function resumed(r, n = 2) {
  await until(() => starts(r.d).length === n && reads(r, starts(r.d)[n - 1].turn).length > 0, 'the resumed turn to run on the host');
  return starts(r.d)[n - 1].turn;
}
/** The host is back with no record of the turn it had. @param {any} r @param {string} turn */
function backWithout(r, turn) {
  r.d.turns.delete(turn);
  r.link.reconnect();
  return until(() => r.link.connected, 'the link').then(() => r.hosts.emit('status', r.host.id, { state: 'connected' }));
}
const failedCards = (/** @type {any} */ r) => items(r).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed');

/** Each state a host’s turn can reach, as steps, and the need it should have shown on the way. */
const STATES = {
  'lost, then replayed': {
    shows: 'failed failed',
    steps: async (/** @type {any} */ r, /** @type {string} */ turn) => {
      await lose(r);
      await back(r, turn);
      r.d.end(turn);
    },
  },
  'lost twice': {
    shows: 'failed failed',
    steps: async (/** @type {any} */ r, /** @type {string} */ turn) => {
      await lose(r);
      await back(r, turn);
      await lose(r);
      await back(r, turn);
      r.d.end(turn);
    },
  },
  'dismissed while lost, then replayed': {
    shows: 'failed failed',
    steps: async (/** @type {any} */ r, /** @type {string} */ turn) => {
      dismissFailed(r.rt, r.t.id, (await lose(r)).id);
      await back(r, turn);
      r.d.end(turn);
    },
  },
  'interrupted, then resumed': {
    shows: 'failed interrupted',
    steps: async (/** @type {any} */ r, /** @type {string} */ turn) => {
      r.hosts.state = 'reconnecting';
      r.d.interrupt(turn);
      await settled(r);
      r.hosts.state = null;
      r.hosts.emit('status', r.host.id, { state: 'connected' });
      r.d.end(await resumed(r));
    },
  },
  'lost, and gone from the host once it’s back': {
    shows: 'failed interrupted',
    steps: async (/** @type {any} */ r, /** @type {string} */ turn) => {
      await lose(r);
      await backWithout(r, turn);
      r.d.end(await resumed(r));
    },
  },
  'lost, then its agent moved to this computer': {
    shows: 'failed interrupted',
    steps: async (/** @type {any} */ r, /** @type {string} */ turn) => {
      await lose(r);
      r.store.emit('persona', { ...r.rt.persona(r.se().personaId), remote: null });
      await backWithout(r, turn);
      await until(() => r.se().remoteTurn.state === 'interrupted', 'Interrupted');
      dismissFailed(r.rt, r.t.id, need(r).itemId);
    },
  },
};

for (const [who, begin] of Object.entries(STARTS)) {
  for (const [state, { shows, steps }] of Object.entries(STATES))
    test(`#2294 each need leads to something drawn in a turn ${who} that is ${state}, and it ends with none`, async () => {
      const r = watched();
      const turn = await begin(r);
      await steps(r, turn);
      await settled(r);
      assert.deepEqual(r.broken, []);
      assert.ok(r.seen.has(shows), `the state showed its need: ${[...r.seen].join(', ')}`);
      assert.deepEqual([need(r), r.se().state], [null, 'idle']);
    });

  test(`#2294 a turn ${who}, interrupted and resumed, needs no one for its Interrupted card, and keeps the question it asked`, async () => {
    const r = watched();
    const turn = await begin(r);
    r.d.tool(turn, 'show_block', { block: QUESTION });
    await until(() => items(r).some((/** @type {any} */ i) => i.kind === 'block'), 'the question');
    const asked = items(r).find((/** @type {any} */ i) => i.kind === 'block').id;
    r.hosts.state = 'reconnecting';
    r.d.interrupt(turn);
    await settled(r);
    assert.equal(need(r).itemId, failedCards(r)[0].id, 'with nothing running, its Resume is the need');
    r.hosts.state = null;
    r.hosts.emit('status', r.host.id, { state: 'connected' });
    assert.equal(need(r)?.itemId, asked, 'as the resume starts, its Resume goes, and the question is the need again');
    const again = await resumed(r);
    assert.match(messageOf(starts(r.d)[1]), /was interrupted before it finished/);
    r.d.end(again);
    await settled(r);
    assert.deepEqual([need(r)?.itemId, r.se().state], [asked, 'needs']);
    assert.deepEqual(r.broken, []);
  });

  test(`#2294 a turn ${who}, lost and then gone from its host, has one card, which says it was interrupted`, async () => {
    const r = watched();
    const turn = await begin(r);
    const lost = await lose(r);
    dismissFailed(r.rt, r.t.id, lost.id);
    // Its backend isn’t registered here any more, so it waits for the person.
    r.rt.placement.registeredAdapter = () => null;
    await backWithout(r, turn);
    await until(() => r.se().remoteTurn.state === 'interrupted', 'Interrupted');
    const cards = failedCards(r);
    assert.deepEqual([cards.length, cards[0].id, cards[0].dismissed], [1, lost.id, false]);
    assert.match(cards[0].error, /^Interrupted on host\.example\.com: the host has no record of it\.$/);
    assert.deepEqual([need(r)?.itemId, r.se().state], [lost.id, 'failed'], 'dismissed while lost, it asks again now that it needs Resume');
  });
}

test('#2294 a turn lost in a topic thread, then gone from its host, needs the person there', async () => {
  const r = watched();
  arrange.putThread(r.rt, { id: 'th_topic', kind: 'topic', parentId: r.t.id, title: 'Topic', members: [], createdAt: 0 });
  arrange.deliver(r.rt, r.se().id, { kind: 'user', text: 'Here' }, { threadId: 'th_topic' });
  await until(() => starts(r.d).length === 1 && reads(r, starts(r.d)[0].turn).length > 0, 'the turn to run on the host');
  await until(() => r.store.items('th_topic').some((/** @type {any} */ i) => i.kind === 'agent'), 'its reply in the topic');
  r.link.giveUp();
  await settled(r);
  r.rt.placement.registeredAdapter = () => null; // so it waits for the person
  await backWithout(r, starts(r.d)[0].turn);
  await until(() => r.se().remoteTurn.state === 'interrupted', 'Interrupted');
  const cards = r.store.items('th_topic').filter((/** @type {any} */ i) => i.status === 'failed');
  assert.deepEqual([cards.length, need(r)?.itemId, need(r)?.threadId], [1, cards[0].id, 'th_topic']);
  assert.deepEqual([failedCards(r), r.broken], [[], []]);
});

test('#2294 a turn lost on a host its agent left, then resumed here by the person, leaves no need once it ends', async () => {
  const r = watched();
  const turn = await STARTS['another agent woke'](r);
  await lose(r);
  r.store.emit('persona', { ...r.rt.persona(r.se().personaId), backend: 'mock', remote: null });
  await backWithout(r, turn);
  await until(() => r.se().remoteTurn.state === 'interrupted', 'Interrupted');
  assert.equal(need(r)?.itemId, failedCards(r)[0].id);
  arrange.withAdapter(r.rt, { name: 'mock', deliver: async (_se, _message, /** @type {any} */ ctx) => void (await ctx.text('Done here.')) });
  r.rt.resumeRemote(r.se().id);
  await settled(r);
  assert.deepEqual([need(r), r.se().state, r.broken], [null, 'idle', []]);
});

test('#2294 a Resume on another host is still taken by the next turn there, which says why the last one stopped', async () => {
  const r = watched();
  const turn = await STARTS['another agent woke'](r);
  await lose(r);
  const other = r.rt.addHost({ name: 'other.example.com' });
  r.store.emit('persona', { ...r.rt.persona(r.se().personaId), remote: { hostId: other.id } });
  await backWithout(r, turn);
  await until(() => r.se().remoteTurn.state === 'interrupted', 'Interrupted');
  r.rt.resumeRemote(r.se().id);
  const again = await resumed(r);
  assert.match(messageOf(starts(r.d)[1]), /was interrupted before it finished/);
  r.d.end(again);
  await settled(r);
  assert.deepEqual([need(r), r.broken], [null, []]);
});

test('#2294 a sign-in’s card is the need until the person resumes, and not once the resumed turn starts', async () => {
  const r = watched({ daemon: { lines: signInLines() } });
  const turn = await STARTS['another agent woke'](r);
  r.d.end(turn, { code: 1, signal: null });
  await settled(r);
  assert.equal(need(r)?.itemId, failedCards(r)[0].id);
  r.rt.resumeRemote(r.se().id);
  assert.equal(need(r), null, 'its Resume went as the turn started');
  await resumed(r);
  assert.deepEqual(r.broken, []);
  arrange.stopTurn(r.rt, r.se().id);
  await settled(r);
});

test('#2294 a failed host turn retried by the person leaves no need for the reply it retried', async () => {
  const lines = fixtureLines().filter((l) => JSON.parse(l).type !== 'result');
  const r = watched({ daemon: { lines } }); // it ends without a result, so it failed
  const turn = await STARTS['the person started'](r);
  r.d.end(turn, { code: 1, signal: null });
  await settled(r);
  const [failed] = failedCards(r);
  assert.equal(need(r)?.itemId, failed.id);
  r.rt.retry(r.t.id, failed.id);
  assert.equal(need(r), null);
  r.d.end(await resumed(r));
  await settled(r);
  assert.deepEqual([need(r), r.broken], [null, []]);
});
