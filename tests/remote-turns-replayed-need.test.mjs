// What an agent needs you for while its host’s turn is replayed (#2294; server/remote/turns-resume.mjs, reattach). A turn
// whose link gave up, or that a Postbox restart cut off, is replayed from its start once its host is back, and the reply
// it had is replaced, which the page doesn’t draw. So the agent’s need can’t go on naming that reply: it goes to
// whatever else still waits, and a question asked during the replay becomes the need.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { fixtureLines } from './fake-daemon.mjs';
import { heldRig } from './remote-turns-held-fixture.mjs';
import { restarted, rig, running, settled, starts, startUp, until } from './remote-turns-helpers.mjs';

const QUESTION = {
  id: 'pick',
  type: 'choice',
  version: 1,
  title: 'Which one?',
  fallback: 'Which one?',
  prompt: 'Which one?',
  options: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
};

const items = (/** @type {any} */ r) => r.store.pending.items(r.t.id);
const need = (/** @type {any} */ r) => r.store.pending.session(r.se().id).needs ?? null;
const reads = (/** @type {any} */ r, /** @type {string} */ turn) =>
  r.d.received.filter((/** @type {any} */ m) => m.type === 'read' && m.turn === turn && !m.log);

/** Another agent, on this computer, wakes the one on the host, and its turn runs there. @param {any} r */
async function woken(r) {
  r.rt.adapters.register({ name: 'mock', deliver: async () => {} });
  const lead = r.rt.ensureSession(r.t.id, r.rt.createPersona({ handle: 'lead', backend: 'mock' }).id);
  assert.equal(r.rt.agentWake(lead.id, 'coder', 'Is hello.txt there?').ok, true);
  await until(() => starts(r.d).length === 1 && reads(r, starts(r.d)[0].turn).length === 1, 'the woken turn to run on the host');
  return { turn: starts(r.d)[0].turn, lead };
}

/** Each way a turn starts: another agent woke it, or the person wrote. */
const STARTS = { 'another agent woke': async (/** @type {any} */ r) => (await woken(r)).turn, 'the person started': running };

/** The link gives up, so the turn’s reply fails and is the need. Returns that reply. @param {any} r */
async function lose(r) {
  await until(() => items(r).some((/** @type {any} */ i) => i.kind === 'agent' && i.handle === 'coder'), 'its reply');
  r.link.giveUp();
  await settled(r);
  const lost = items(r).find((/** @type {any} */ i) => i.id === need(r)?.itemId);
  assert.deepEqual([need(r)?.kind, lost?.status], ['failed', 'failed'], 'with the link lost, the failed reply is the need');
  return lost;
}

/** The host is back, and the turn is attached again and replayed. @param {any} r @param {string} turn */
async function back(r, turn) {
  const before = reads(r, turn).length;
  r.link.reconnect();
  await until(() => r.link.connected, 'the link');
  r.hosts.emit('status', r.host.id, { state: 'connected' });
  await until(() => r.rt.turns.size === 1 && reads(r, turn).length > before, 'the replay');
}

const replaced = (/** @type {any} */ r, /** @type {any} */ it) => assert.equal(r.store.pending.item(r.t.id, it.id).status, 'replaced');

for (const [who, begin] of Object.entries(STARTS)) {
  test(`#2294 a turn ${who}, replayed once its host is back, needs no one for the reply it replaced`, async () => {
    const r = rig();
    const turn = await begin(r);
    const lost = await lose(r);
    await back(r, turn);
    replaced(r, lost);
    assert.equal(need(r), null);
    r.d.end(turn);
    await settled(r);
    assert.deepEqual([need(r), r.se().state], [null, 'idle']);
  });

  test(`#2294 a question asked while a turn ${who} is replayed becomes the need`, async () => {
    const r = rig();
    const turn = await begin(r);
    await lose(r);
    await back(r, turn);
    r.d.tool(turn, 'show_block', { block: QUESTION });
    await until(() => items(r).some((/** @type {any} */ i) => i.kind === 'block'), 'the question');
    assert.deepEqual([need(r)?.kind, need(r)?.itemId], ['block', items(r).find((/** @type {any} */ i) => i.kind === 'block').id]);
    r.d.end(turn);
    await settled(r);
  });

  test(`#2294 a question a turn ${who} asked before its link was lost is the need again, during the replay and after it`, async () => {
    const r = rig();
    const turn = await begin(r);
    r.d.tool(turn, 'show_block', { block: QUESTION });
    await until(() => items(r).some((/** @type {any} */ i) => i.kind === 'block'), 'the question');
    const asked = items(r).find((/** @type {any} */ i) => i.kind === 'block').id;
    await lose(r);
    await back(r, turn);
    assert.equal(need(r)?.itemId, asked);
    r.d.end(turn);
    await settled(r);
    assert.deepEqual([need(r)?.itemId, r.se().state], [asked, 'needs']);
  });

  test(`#2294 a reply of a turn ${who} that named the person asks them no more once it’s replaced, and the replay’s own does`, async () => {
    const all = fixtureLines().map((l) => l.replaceAll('"I ran ', '"@robin I ran '));
    const end = all.findIndex((l) => JSON.parse(l).type === 'result');
    const r = rig({ daemon: { lines: all.slice(0, end) } });
    const robin = { id: 'pn_robin', username: 'robin', name: 'Robin Example' };
    r.store.emit('person', robin);
    const turn = await begin(r);
    await until(() => items(r).some((/** @type {any} */ i) => /@robin/.test(i.text ?? '')), 'the mention');
    const lost = await lose(r);
    assert.deepEqual(
      r.se().asked?.map((/** @type {any} */ a) => a.itemId),
      [lost.id],
      'the reply asked them as it failed',
    );
    await back(r, turn);
    replaced(r, lost);
    assert.deepEqual([need(r), r.se().asked ?? []], [null, []]);
    r.d.append(turn, all[end]);
    r.d.end(turn);
    await settled(r);
    const reply = items(r).find((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'done' && /@robin/.test(i.text));
    assert.deepEqual([need(r)?.kind, need(r)?.itemId, need(r)?.for], ['mention', reply.id, [robin.id]]);
  });
}

test('#2294 a wake request still open stays the need when the failed reply above it is replaced', async () => {
  const r = rig();
  const { turn } = await woken(r);
  const hop = arrange.post(r.rt, r.t.id, { kind: 'hop', fromSessionId: r.se().id, to: 'lead', status: 'open' });
  await lose(r);
  await back(r, turn);
  assert.deepEqual([need(r)?.kind, need(r)?.itemId], ['hop', hop.id]);
  r.d.end(turn);
  await settled(r);
});

test('#2294 after a restart, a turn another agent woke needs no one for the failed reply its replay replaced', async () => {
  const { store, d } = restarted();
  const r = rig({ store, d });
  const se = r.se();
  const [reply, card] = ['agent', 'permission'].map((kind) => items(r).find((/** @type {any} */ i) => i.kind === kind));
  arrange.setItem(r.rt, r.t.id, card.id, { status: 'expired' });
  arrange.setItem(r.rt, r.t.id, reply.id, { status: 'failed', error: 'The connection gave up.' });
  const origin = { kind: 'agent', movesOn: false, from: 'lead', woke: { by: 'lead' }, message: null };
  const needs = { kind: 'failed', itemId: reply.id, text: 'The connection gave up.' };
  arrange.setSession(r.rt, se.id, { state: 'failed', lastTurnId: 'turn_old', needs, remoteTurn: { ...se.remoteTurn, state: 'lost', origin } });
  startUp(r);
  await until(() => r.rt.turns.size === 1, 'the replay');
  replaced(r, reply);
  assert.equal(need(r), null);
  d.end('host-turn-1');
  await settled(r);
});

test('#2294 a link lost and back behind a held commit leaves no need for the reply it replaced (#623)', async () => {
  const r = await heldRig();
  const { turn } = await woken(r);
  const release = await r.hold();
  const lost = await lose(r);
  await back(r, turn);
  replaced(r, lost);
  assert.equal(need(r), null);
  await release();
  assert.equal(r.se().needs, null, 'as published too');
  r.d.end(turn);
  await settled(r);
  await r.close();
});
