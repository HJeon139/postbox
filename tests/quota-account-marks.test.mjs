// Out-of-quota marks when places share an account (#2484; server/turn-quota.mjs): a refusal on this computer marks every
// agent on the account, one on a host only that host’s, and the notice names the place refused. Moved from
// tests/quota-accounts.test.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { learnAccount } from '../server/quota-accounts.mjs';
import { outOfQuota, quotaMoved } from '../server/turn-quota.mjs';
import { setup } from './side-threads-fixture.mjs';

const MINE = 'a'.repeat(64);

test('#2484 when the shared account runs out, its agents here and on the host are all marked out of quota', async () => {
  const f = setup();
  for (const [p, remote] of [
    [f.a, null],
    [f.b, { hostId: 'h1' }],
  ]) {
    const persona = f.store.state.personas[p.id];
    f.store.emit('persona', { ...persona, backend: 'claude-code', ...(remote ? { remote } : {}), version: (persona.version ?? 1) + 1 });
  }
  learnAccount(f.rt, 'claude-code', MINE);
  learnAccount(f.rt, 'claude-code@h1', MINE);
  await f.store.flush();
  const alpha = f.store.pending.session(f.alpha.id);
  f.rt.sessions.update(alpha.id, { state: 'failed', quota: outOfQuota(f.rt, alpha, Date.now() + 3_600_000, f.t.id) });
  assert.ok(f.store.pending.session(f.beta.id).quota, 'beta, on the host, uses the same account');
  await f.store.flush();
});

test('#2484 a refusal on a host marks only that host’s agents: a host’s word doesn’t stop this computer’s', async () => {
  const f = setup();
  for (const [p, remote] of [
    [f.a, null],
    [f.b, { hostId: 'h1' }],
  ]) {
    const persona = f.store.state.personas[p.id];
    f.store.emit('persona', { ...persona, backend: 'claude-code', ...(remote ? { remote } : {}), version: (persona.version ?? 1) + 1 });
  }
  learnAccount(f.rt, 'claude-code', MINE);
  learnAccount(f.rt, 'claude-code@h1', MINE);
  await f.store.flush();
  const beta = f.store.pending.session(f.beta.id);
  f.rt.sessions.update(beta.id, { state: 'failed', quota: outOfQuota(f.rt, beta, Date.now() + 3_600_000, f.t.id) });
  assert.equal(f.store.pending.session(f.alpha.id).quota ?? null, null, 'alpha, on this computer, tries its own turn');
  await f.store.flush();
});

/** Puts the setup’s agents on the given places, as written. @param {any} f @param {[any, string, any][]} places */
function placeAgents(f, places) {
  for (const [p, backend, remote] of places) {
    const persona = f.store.state.personas[p.id];
    const { remote: _was, ...rest } = persona;
    f.store.emit('persona', { ...rest, backend, ...(remote ? { remote } : {}), version: (persona.version ?? 1) + 1 });
  }
}

test('#2484 an agent that moves onto the account takes a host’s mark only on that host', async () => {
  const f = setup();
  placeAgents(f, [
    [f.a, 'mock', null],
    [f.b, 'claude-code', { hostId: 'h1' }],
  ]);
  learnAccount(f.rt, 'claude-code', MINE);
  learnAccount(f.rt, 'claude-code@h1', MINE);
  await f.store.flush();
  const beta = f.store.pending.session(f.beta.id);
  f.rt.sessions.update(beta.id, { state: 'failed', quota: outOfQuota(f.rt, beta, Date.now() + 3_600_000, f.t.id) });
  const move = (/** @type {string} */ backend, /** @type {any} */ remote) => {
    const was = f.store.pending.persona(f.a.id);
    placeAgents(f, [[f.a, backend, remote]]);
    quotaMoved(f.rt, f.store.pending.persona(f.a.id), was);
  };
  move('claude-code', null);
  assert.equal(f.store.pending.session(f.alpha.id).quota ?? null, null, 'moved here, it doesn’t stop on the host’s word');
  move('mock', null);
  move('claude-code', { hostId: 'h1' });
  assert.equal(f.store.pending.session(f.alpha.id).quota?.from, 'claude-code@h1', 'moved to that host, it takes its mark');
  await f.store.flush();
});

test('#2484 a host’s run-out is noticed by the host’s name, and this computer’s own, right after, is noticed too', async () => {
  const f = setup();
  placeAgents(f, [
    [f.a, 'claude-code', null],
    [f.b, 'claude-code', { hostId: 'h1' }],
  ]);
  learnAccount(f.rt, 'claude-code', MINE);
  learnAccount(f.rt, 'claude-code@h1', MINE);
  await f.store.flush();
  /** @type {string[]} */
  const titles = [];
  const notify = f.rt.threads.notify.bind(f.rt.threads);
  f.rt.threads.notify = (/** @type {any[]} */ ...a) => {
    titles.push(a[2]);
    return notify(...a);
  };
  for (const id of [f.beta.id, f.alpha.id]) {
    const se = f.store.pending.session(id);
    f.rt.sessions.update(id, { state: 'failed', quota: outOfQuota(f.rt, se, Date.now() + 3_600_000, f.t.id) });
  }
  assert.deepEqual(titles, ['Claude Code on its host is out of quota', 'Claude Code is out of quota']);
  await f.store.flush();
});

/** The setup’s two agents on one account, alpha here and beta on h1, the account’s places read. @returns {Promise<any>} */
async function sharedAccount() {
  const f = setup();
  placeAgents(f, [
    [f.a, 'claude-code', null],
    [f.b, 'claude-code', { hostId: 'h1' }],
  ]);
  learnAccount(f.rt, 'claude-code', MINE);
  learnAccount(f.rt, 'claude-code@h1', MINE);
  await f.store.flush();
  return f;
}

/** Moves a setup agent to another place, as written, and tells turn-quota. @param {any} f @param {any} p @param {string} backend @param {any} remote */
function moveTo(f, p, backend, remote) {
  const was = f.store.pending.persona(p.id);
  placeAgents(f, [[p, backend, remote]]);
  quotaMoved(f.rt, f.store.pending.persona(p.id), was);
}

test('#2484 an agent moved from a host to this computer on the same account drops the host’s mark', async () => {
  const f = await sharedAccount();
  const beta = f.store.pending.session(f.beta.id);
  f.rt.sessions.update(beta.id, { state: 'failed', quota: outOfQuota(f.rt, beta, Date.now() + 3_600_000, f.t.id) });
  assert.equal(f.store.pending.session(f.beta.id).quota?.from, 'claude-code@h1');
  moveTo(f, f.b, 'claude-code', null);
  assert.equal(f.store.pending.session(f.beta.id).quota ?? null, null, 'here, the host’s word doesn’t hold');
  await f.store.flush();
});

test('#2484 a mark this computer made stays with an agent that moves to a host on the same account', async () => {
  const f = await sharedAccount();
  const alpha = f.store.pending.session(f.alpha.id);
  f.rt.sessions.update(alpha.id, { state: 'failed', quota: outOfQuota(f.rt, alpha, Date.now() + 3_600_000, f.t.id) });
  moveTo(f, f.a, 'claude-code', { hostId: 'h1' });
  assert.equal(f.store.pending.session(f.alpha.id).quota?.from, 'claude-code', 'this computer’s mark holds everywhere');
  await f.store.flush();
});

test('#2484 a mark from before marks said where they came from counts as made where its agent was', async () => {
  const f = await sharedAccount();
  const until = Date.now() + 3_600_000;
  // beta’s old mark, with no `from`: made on h1, where beta was.
  f.rt.sessions.update(f.beta.id, { quota: { until } });
  moveTo(f, f.a, 'mock', null);
  moveTo(f, f.a, 'claude-code', null);
  assert.equal(f.store.pending.session(f.alpha.id).quota ?? null, null, 'moving here, alpha doesn’t take a host’s old mark');
  moveTo(f, f.b, 'claude-code', null);
  assert.equal(f.store.pending.session(f.beta.id).quota ?? null, null, 'beta, moved here, drops its own old host mark');
  f.rt.sessions.update(f.beta.id, { quota: { until } });
  moveTo(f, f.a, 'mock', null);
  moveTo(f, f.a, 'claude-code', null);
  assert.deepEqual(f.store.pending.session(f.alpha.id).quota, { until }, 'an old mark held here holds for an agent moving here');
  await f.store.flush();
});
