// Places signed in to one account share one quota (#2484; server/quota-accounts.mjs, shared/quota-key.mjs). A host
// signed in to this computer’s Claude account showed a second bar with the same figures, and when that account ran out
// only the agents of the place whose turn was refused were marked out of it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAccount, learnAccount, REFRESH_MS } from '../server/quota-accounts.mjs';
import { recordQuota } from '../server/quota-usage.mjs';
import { outOfQuota } from '../server/turn-quota.mjs';
import { quotaKeyOf } from '../shared/quota-key.mjs';
import { setup } from './side-threads-fixture.mjs';

const MINE = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const HOST = { backend: 'claude-code', remote: { hostId: 'h1' } };
const HERE = { backend: 'claude-code' };

/** The little of a runtime the registry and recordQuota read: the personas, the quota records, and the store’s emit. */
function fakeRt(personas = {}) {
  /** @type {any[]} */
  const emitted = [];
  const rt = {
    s: { personas, quota: /** @type {Record<string, any>} */ ({}), sessions: {} },
    store: {
      emit: (/** @type {string} */ type, /** @type {any} */ d) => {
        emitted.push([type, d]);
        if (type === 'remove') delete rt.s.quota[d.id];
        else rt.s.quota[d.id] = d;
      },
    },
  };
  return { rt, emitted };
}
const report = (used) => ({ status: 'ok', windows: [{ name: '7 d', used, resetsAt: 1_800_000_000_000 }] });

test('#2484 the key follows a place’s record to the one it shares an account with, and is the place’s without one', () => {
  assert.equal(quotaKeyOf(HOST), 'claude-code@h1');
  assert.equal(quotaKeyOf(HOST, {}), 'claude-code@h1');
  assert.equal(quotaKeyOf(HOST, { 'claude-code@h1': { as: 'claude-code' } }), 'claude-code');
  assert.equal(quotaKeyOf(HERE, { 'claude-code@h1': { as: 'claude-code' } }), 'claude-code');
});

test('#2484 a host on this computer’s account reports under this computer’s key, and its own figures go there', () => {
  const { rt } = fakeRt({ here: HERE, there: HOST });
  recordQuota(rt, { personaId: 'here' }, report(0.12), 1000);
  recordQuota(rt, { personaId: 'there' }, report(0.13), 2000);
  learnAccount(rt, 'claude-code', MINE);
  learnAccount(rt, 'claude-code@h1', MINE);
  assert.equal(rt.s.quota['claude-code@h1'].as, 'claude-code');
  assert.equal(rt.s.quota['claude-code@h1'].windows, undefined, 'it holds no figures of its own');
  assert.equal(rt.s.quota['claude-code'].windows[0].used, 0.13, 'its newer figure was carried over');
  recordQuota(rt, { personaId: 'there' }, report(0.2), 3000);
  assert.equal(rt.s.quota['claude-code'].windows[0].used, 0.2);
  assert.deepEqual(Object.keys(rt.s.quota).sort(), ['claude-code', 'claude-code@h1']);
});

test('#2484 a host on another account keeps its own bar, and one that signs in to another leaves the shared key', () => {
  const { rt } = fakeRt({ here: HERE, there: HOST });
  learnAccount(rt, 'claude-code', MINE);
  learnAccount(rt, 'claude-code@h1', OTHER);
  assert.equal(rt.s.quota['claude-code@h1'], undefined);
  learnAccount(rt, 'claude-code@h1', MINE);
  assert.equal(rt.s.quota['claude-code@h1'].as, 'claude-code');
  learnAccount(rt, 'claude-code@h1', OTHER);
  assert.equal(rt.s.quota['claude-code@h1'], undefined, 'it reports under its own key again');
  learnAccount(rt, 'claude-code@h1', MINE);
  learnAccount(rt, 'claude-code@h1', null);
  assert.equal(rt.s.quota['claude-code@h1'], undefined, 'one that names no account shares with none');
});

test('#2484 after a restart, a place read alone keeps sharing until the other is read; a host not heard changes nothing', async () => {
  const { rt } = fakeRt({ there: HOST });
  rt.s.quota['claude-code@h1'] = { id: 'claude-code@h1', backend: 'claude-code', host: 'h1', as: 'claude-code', seenAt: 1 };
  learnAccount(rt, 'claude-code@h1', MINE);
  assert.equal(rt.s.quota['claude-code@h1'].as, 'claude-code', 'this computer’s account isn’t known yet');
  /** @type {any[]} */
  const asked = [];
  const read = async (/** @type {string} */ backend, /** @type {string | null} */ host) => {
    asked.push([backend, host]);
    return undefined;
  };
  await checkAccount(rt, HOST, { now: 10 * REFRESH_MS, read });
  await checkAccount(rt, HOST, { now: 10 * REFRESH_MS + 1, read });
  assert.deepEqual(asked, [['claude-code', 'h1']], 'asked once in REFRESH_MS');
  assert.equal(rt.s.quota['claude-code@h1'].as, 'claude-code', 'not heard isn’t another account');
  await checkAccount(rt, { backend: 'kiro-cli' }, { now: 0, read });
  assert.equal(asked.length, 1, 'a harness whose account isn’t read isn’t asked');
});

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

test('#2484 on this computer only a real adapter reads its account: a fake one never runs the person’s CLI', async () => {
  const { rt } = fakeRt({ here: HERE });
  let reads = 0;
  const adapter = { name: 'claude-code' };
  /** @type {any} */ (rt).adapters = { names: () => ['claude-code'], get: () => adapter };
  await checkAccount(rt, HERE, { now: 0 });
  rt.s.quota['claude-code@h1'] = { id: 'claude-code@h1', backend: 'claude-code', host: 'h1', windows: [], seenAt: 1 };
  learnAccount(rt, 'claude-code@h1', MINE);
  assert.equal(rt.s.quota['claude-code@h1'].as, undefined, 'a fake adapter’s place stays unread');
  Object.assign(adapter, {
    readAccount: async () => {
      reads++;
      return MINE;
    },
  });
  await checkAccount(rt, HERE, { now: 2 * REFRESH_MS });
  assert.equal(reads, 1);
  assert.equal(rt.s.quota['claude-code@h1'].as, 'claude-code');
});
