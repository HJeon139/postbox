// A host’s link that gives up during a turn and comes back, for the tests of what the agent needs you for meanwhile
// (#2294; tests/remote-turns-replayed-need.test.mjs, tests/remote-turns-needs-drawn.test.mjs).

import assert from 'node:assert/strict';
import { running, settled, starts, until } from './remote-turns-helpers.mjs';

export const QUESTION = {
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

export const items = (/** @type {any} */ r) => r.store.pending.items(r.t.id);
export const need = (/** @type {any} */ r) => r.store.pending.session(r.se().id).needs ?? null;
export const reads = (/** @type {any} */ r, /** @type {string} */ turn) =>
  r.d.received.filter((/** @type {any} */ m) => m.type === 'read' && m.turn === turn && !m.log);

/** Another agent, on this computer, wakes the one on the host, and its turn runs there. @param {any} r */
export async function woken(r) {
  r.rt.adapters.register({ name: 'mock', deliver: async () => {} });
  const lead = r.rt.ensureSession(r.t.id, r.rt.createPersona({ handle: 'lead', backend: 'mock' }).id);
  assert.equal(r.rt.agentWake(lead.id, 'coder', 'Is hello.txt there?').ok, true);
  await until(() => starts(r.d).length === 1 && reads(r, starts(r.d)[0].turn).length === 1, 'the woken turn to run on the host');
  return { turn: starts(r.d)[0].turn, lead };
}

/** Each way a turn starts: another agent woke it, or the person wrote. */
export const STARTS = { 'another agent woke': async (/** @type {any} */ r) => (await woken(r)).turn, 'the person started': running };

/** The link gives up, so the turn’s reply fails and is the need. Returns that reply. @param {any} r */
export async function lose(r) {
  await until(() => items(r).some((/** @type {any} */ i) => i.kind === 'agent' && i.handle === 'coder'), 'its reply');
  r.link.giveUp();
  await settled(r);
  const lost = items(r).find((/** @type {any} */ i) => i.id === need(r)?.itemId);
  assert.deepEqual([need(r)?.kind, lost?.status], ['failed', 'failed'], 'with the link lost, the failed reply is the need');
  return lost;
}

/** The host is back, and the turn is attached again and replayed. @param {any} r @param {string} turn */
export async function back(r, turn) {
  const before = reads(r, turn).length;
  r.link.reconnect();
  await until(() => r.link.connected, 'the link');
  r.hosts.emit('status', r.host.id, { state: 'connected' });
  await until(() => r.rt.turns.size === 1 && reads(r, turn).length > before, 'the replay');
}
