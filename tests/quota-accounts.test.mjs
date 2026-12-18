// Places signed in to one account share one quota (#2484; server/quota-accounts.mjs, shared/quota-key.mjs). A host
// signed in to this computer’s Claude account showed a second bar with the same figures, and when that account ran out
// only the agents of the place whose turn was refused were marked out of it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { checkAccount, learnAccount, REFRESH_MS } from '../server/quota-accounts.mjs';
import { recordQuota } from '../server/quota-usage.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { outOfQuota, quotaMoved } from '../server/turn-quota.mjs';
import { placeOfKey, quotaKeyOf } from '../shared/quota-key.mjs';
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

test('#2484 places that name no account never share one: signed out, an API key or a cloud provider each keep their own', () => {
  const { rt } = fakeRt();
  for (const key of ['claude-code', 'claude-code@h1', 'claude-code@h2']) {
    rt.s.quota[key] = { id: key, ...placeOfKey(key), status: 'ok', windows: report(0.1).windows, seenAt: 1 };
    learnAccount(rt, key, null);
  }
  for (const key of ['claude-code', 'claude-code@h1', 'claude-code@h2']) assert.equal(rt.s.quota[key].as, undefined, key);
});

test('#2484 a place not heard keeps sharing; one that names no account leaves', async () => {
  const { rt } = fakeRt({ there: HOST });
  learnAccount(rt, 'claude-code', MINE);
  learnAccount(rt, 'claude-code@h1', MINE);
  assert.equal(rt.s.quota['claude-code@h1'].as, 'claude-code');
  await checkAccount(rt, HOST, { now: 10 * REFRESH_MS, read: async () => undefined });
  assert.equal(rt.s.quota['claude-code@h1'].as, 'claude-code', 'not heard');
  await checkAccount(rt, HOST, { now: 20 * REFRESH_MS, read: async () => null });
  assert.equal(rt.s.quota['claude-code@h1'], undefined, 'no account');
});

test('#2484 a turn’s quota report reads its place’s account, through its adapter, and shares the key by it', async () => {
  const store = new Store(null);
  let reads = 0;
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register({
      name: 'claude-code',
      async folderFor() {
        return null;
      },
      async readAccount() {
        reads++;
        return MINE;
      },
      async deliver(_session, _message, ctx) {
        ctx.quota(report(0.3));
        ctx.text('Done.');
      },
    }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  store.emit('quota', { id: 'claude-code@h1', backend: 'claude-code', host: 'h1', status: 'ok', windows: report(0.3).windows, seenAt: 1 });
  learnAccount(rt, 'claude-code@h1', MINE);
  const a = rt.createPersona({ handle: 'reporter', backend: 'claude-code' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [a.id] });
  rt.sendMessage(t.id, { text: '@reporter go' });
  for (let i = 0; i < 200 && !store.state.quota['claude-code@h1']?.as; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(reads, 1);
  assert.equal(store.state.quota['claude-code@h1']?.as, 'claude-code');
  rt.close?.();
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

test('#2484 each runtime reads with a salt of its own, random, and gives it to the local read', async () => {
  /** @type {string[]} */
  const salts = [];
  const runtime = () => {
    const { rt } = fakeRt({ here: HERE });
    const readAccount = async (/** @type {string} */ salt) => {
      salts.push(salt);
      return MINE;
    };
    const adapter = { name: 'claude-code', readAccount };
    /** @type {any} */ (rt).adapters = { names: () => ['claude-code'], get: () => adapter };
    return rt;
  };
  const one = runtime();
  await checkAccount(one, HERE, { now: 0 });
  await checkAccount(one, HERE, { now: 2 * REFRESH_MS });
  await checkAccount(runtime(), HERE, { now: 0 });
  assert.equal(salts.length, 3);
  for (const salt of salts) assert.match(salt, /^[0-9a-f]{64}$/);
  assert.equal(salts[0], salts[1], 'one runtime keeps its salt');
  assert.notEqual(salts[0], salts[2], 'another runtime makes its own');
});
