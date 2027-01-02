// Agents already saved (#2980; designs/architecture/model-tiers.md, “Agents already saved”): one still on a model
// Postbox filled in moves to its harness’s default tier, once, as the store loads; every other keeps its model for good.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { toBoilerplate } from '../server/seed.mjs';
import { Store } from '../server/store.mjs';
import { tierOf } from '../shared/model-setting.mjs';
import { tempDir } from './temp-dirs.mjs';

const LISTS = { 'antigravity-cli': ['gemini-9-neon-low', 'gemini-9-neon-medium', 'gemini-9-neon-high'] };

/** Postbox on a data folder, as a start makes it. @param {string} dir */
async function start(dir) {
  const store = await new Store(dir).load();
  const adapters = new AdapterRegistry();
  for (const name of ['claude-code', 'antigravity-cli', 'codex', 'kiro-cli', 'mock']) adapters.register({ name, capabilities: {} });
  adapters.models = /** @type {any} */ ({ last: (/** @type {string} */ b) => /** @type {any} */ (LISTS)[b] ?? [] });
  const rt = new Runtime({ store, adapters, config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 } });
  const of = (/** @type {string} */ handle) => Object.values(store.state.personas).find((p) => p.handle === handle);
  /** An agent as an older Postbox wrote it, with no field of its own for the tier. @param {string} handle @param {any} spec */
  const older = (handle, spec) => {
    const { modelTier, ...p } = rt.createPersona({ handle, backend: 'claude-code', model: 'x', effort: 'medium' });
    store.emit('persona', { ...p, ...spec });
  };
  return { store, rt, of, older, end: () => store.close() };
}

/** @param {(r: Awaited<ReturnType<typeof start>>) => void} before @param {string} [dir] */
async function restarted(before, dir = tempDir('pb-saved-')) {
  const r = await start(dir);
  before(r);
  await r.end();
  return { dir, ...(await start(dir)) };
}

test('an agent still on a model Postbox filled in moves to its harness’s default tier, and runs at the effort the old ID named', async () => {
  const r = await restarted(({ older }) => {
    older('claude', { model: 'claude-opus-5-5' });
    older('hydrogen', { backend: 'antigravity-cli', model: 'gemini-4-hydrogen-high' });
    older('flash', { backend: 'antigravity-cli', model: 'gemini-3.8-flash-high', retired: true });
  });
  const said = (/** @type {string} */ h) => [r.of(h)?.model, r.of(h)?.modelTier, r.of(h)?.effort];
  assert.deepEqual(said('claude'), ['opus', { tier: 'high', filled: 'opus' }, 'medium']);
  const neon = ['gemini-9-neon-high', { tier: 'medium', filled: 'gemini-9-neon-high' }, 'high'];
  assert.deepEqual(said('hydrogen'), neon);
  assert.deepEqual(said('flash'), neon, 'one they removed, which they may bring back');
  await r.end();
});

test('every other agent keeps its model as one someone named, temporary agents included', async () => {
  const kept = /** @type {Record<string, any>} */ ({
    sonnet: { model: 'claude-sonnet-5-5' },
    suffix: { model: 'claude-opus-5-5[1m]' },
    bedrock: { model: 'global.anthropic.claude-opus-5-5' },
    elsewhere: { backend: 'kiro-cli', model: 'claude-opus-5-5' },
    codex: { backend: 'codex', model: 'auto' },
    child: { model: 'claude-opus-5-5', child: { of: 'pe_1' } },
  });
  const r = await restarted(({ older }) => {
    for (const [h, spec] of Object.entries(kept)) older(h, spec);
  });
  for (const [h, spec] of Object.entries(kept)) assert.deepEqual([r.of(h)?.model, r.of(h)?.modelTier], [spec.model, { tier: 'named' }], h);
  await r.end();
});

test('a model someone names stays through restarts and an older Postbox’s edit, even the one Postbox once filled in', async () => {
  let r = await restarted(({ older }) => older('pin', { model: 'claude-opus-5-5' }));
  r.rt.updatePersona(r.of('pin').id, { model: 'claude-opus-5-5' });
  r.rt.createPersona({ handle: 'new', backend: 'claude-code', model: 'claude-opus-5-5' });
  for (let i = 0; i < 2; i++) {
    await r.end();
    r = { dir: r.dir, ...(await start(r.dir)) };
    const pin = r.of('pin');
    r.store.emit('persona', { ...pin, description: 'edited', version: pin.version + 1 }); // as an older Postbox edits it
  }
  for (const h of ['pin', 'new']) assert.deepEqual([r.of(h).model, tierOf(r.of(h))], ['claude-opus-5-5', null], h);
  const seq = r.store.state.seq;
  await r.end();
  r = { dir: r.dir, ...(await start(r.dir)) };
  assert.equal(r.store.state.seq, seq, 'it runs once: another start writes nothing');
  await r.end();
});

test('a temporary agent made a room agent keeps the model it was started on', async () => {
  let r = await restarted(({ older }) => older('helper', { model: 'claude-opus-5-5', child: { of: 'pe_1' } }));
  r.rt.personas.unmarkChild(r.of('helper').id);
  await r.end();
  r = { dir: r.dir, ...(await start(r.dir)) };
  assert.deepEqual([r.of('helper').model, tierOf(r.of('helper'))], ['claude-opus-5-5', null]);
  await r.end();
});

test('a saved boilerplate moves the same way, with the effort its old ID named', async () => {
  const r = await restarted(({ store }) => {
    const of = (/** @type {string} */ handle, /** @type {any} */ spec) => ({
      ...toBoilerplate({ handle, description: '', instructions: '', tools: [], ...spec }),
      id: `bp-${handle}`,
    });
    store.emit('boilerplate', of('gem', { backend: 'antigravity-cli', model: 'gemini-4-hydrogen-high' }));
    store.emit('boilerplate', of('son', { backend: 'claude-code', model: 'claude-sonnet-5-5' }));
    store.emit('boilerplate', of('words', { backend: 'mock' }));
  });
  const { 'bp-gem': gem, 'bp-son': son, 'bp-words': words } = r.store.state.boilerplates;
  assert.deepEqual([tierOf(gem), gem.effort], ['medium', 'high']);
  assert.deepEqual([son.model, son.modelTier], ['claude-sonnet-5-5', { tier: 'named' }]);
  assert.equal('modelTier' in words, false, 'one with no model has none to keep');
  await r.end();
});
