// A tier passes over a model that keeps failing (#2980; designs/architecture/model-tiers.md, “When there’s no such
// model”): on a Bedrock host, a sign-in listed models it couldn’t run (#1977). Ids here are ones no one has released.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { exitFailure } from '../server/adapters/claude-result.mjs';
import { withQuota, withTransient } from '../server/harness-failure.mjs';
import { ModelLists } from '../server/model-lists.mjs';
import { keepListsCurrent } from '../server/model-refresh.mjs';
import { modelNow } from '../server/model-tiers.mjs';
import { tempDir } from './temp-dirs.mjs';

const DAY = 24 * 60 * 60_000;
const settle = () => new Promise((r) => setImmediate(r));

/** One agent on a tier, whose turns the test ends as it likes. @param {string} [backend] @param {any} [o] */
function setup(backend = 'codex', { tier = 'high', effort = 'medium', hostId = null, listed = ['gpt-9-astra', 'gpt-8-astra', 'gpt-9-sol'] } = {}) {
  const clock = { at: 1_000_000, cli: 'v1' };
  const cli = { models: listed };
  const adapter = { name: backend, bin: 'cli', capabilities: { remote: {} }, listModels: async (/** @type {any} */ on) => (on ? on() : cli.models) };
  const adapters = new AdapterRegistry().register(adapter);
  const file = join(tempDir('pb-pass-over-'), 'model-lists.json');
  const open = () => new ModelLists(adapters, { file, now: () => clock.at, listOnHost: async () => cli.models });
  const lists = open();
  adapters.models = lists;
  const persona = { backend, effort, model: 'x', remote: hostId ? { hostId } : null };
  const rt = /** @type {any} */ ({ bus: new EventEmitter(), adapters, s: { personas: { a: persona } } });
  lists.runs.listen(rt);
  const now = () => modelNow(adapters, persona, /** @type {any} */ (tier));
  /** A turn on the model the tier means now, which answers, or fails. @param {any} [err]  true for a failure of its model’s @param {any} [turn] */
  const turn = (err, turn = {}) => {
    clock.at += 1000;
    const t = { model: now(), steps: [], said: err ? '' : 'Done.', ...(err ? { endErr: err === true ? new Error('403') : err } : {}), ...turn };
    rt.bus.emit(err ? 'turn.failed' : 'turn.ended', { turn: t, se: { personaId: 'a' } });
    return t.model;
  };
  return { clock, cli, rt, lists, adapters, open, now, turn, list: () => lists.list(backend, hostId, { again: true }) };
}

test('after two failures in a row the next turn tries the next newest, and if that answers the first is passed over for a day', async () => {
  const r = setup();
  await r.list();
  assert.equal(r.turn(true), 'gpt-9-astra');
  assert.equal(r.turn(true), 'gpt-9-astra', 'one failure moves nothing');
  assert.equal(r.turn(), 'gpt-8-astra');
  r.clock.at += DAY - 10_000;
  assert.equal(r.now(), 'gpt-8-astra');
  r.clock.at += 10_000;
  assert.equal(r.turn(true), 'gpt-9-astra', 'tried again after a day');
  assert.equal(r.turn(), 'gpt-8-astra', 'and one more failure is enough');
});

test('if the next one fails too, the cause is probably not the model, so the newest runs again', async () => {
  const r = setup();
  await r.list();
  for (const _ of [1, 2, 3]) r.turn(true);
  assert.equal(r.now(), 'gpt-9-astra');
});

test('a failure of the next one from before the newest’s own doesn’t keep it from being tried', async () => {
  const r = setup();
  await r.list();
  r.lists.runs.record('codex', 'gpt-8-astra', 'failed');
  r.turn(true);
  r.turn(true);
  assert.equal(r.now(), 'gpt-8-astra');
});

test('two failures with an answer between them move nothing', async () => {
  const r = setup();
  await r.list();
  r.turn(true);
  r.turn();
  r.turn(true);
  assert.equal(r.now(), 'gpt-9-astra');
});

test('the next one is the next tier down when the family has no other version, or the same version under another name', async () => {
  const codex = setup('codex', { listed: ['gpt-9-astra', 'gpt-9-sol'] });
  const agy = setup('antigravity-cli', { listed: ['gemini-9-carbon-high', 'gemini-9-carbon-low', 'gemini-9-neon-high', 'gemini-9-neon-medium'] });
  const claude = setup('claude-code', { listed: [] });
  for (const r of [codex, agy, claude]) {
    await r.list();
    r.turn(true);
    r.turn(true);
  }
  assert.deepEqual([codex.now(), agy.now(), claude.now()], ['gpt-9-sol', 'gemini-9-neon-medium', 'sonnet']);
});

test('with nothing below it, the model keeps running', async () => {
  const r = setup('claude-code', { tier: 'low', listed: [] });
  r.turn(true);
  r.turn(true);
  assert.equal(r.now(), 'haiku');
});

test('a network, quota, passing or sign-in failure never counts', async () => {
  const signedOut = { result: { type: 'result', subtype: 'success', is_error: true, error: 'authentication_failed', result: 'Failed to authenticate.' } };
  const errors = [
    withQuota(new Error('quota'), { until: null }),
    withTransient(new Error('overloaded'), 529),
    Object.assign(new Error('socket'), { code: 'ECONNRESET' }),
    exitFailure(signedOut, 1, ''),
  ];
  for (const err of errors) {
    const r = setup('claude-code');
    for (const _ of [1, 2]) r.turn(err);
    assert.equal(r.now(), 'opus', err?.message);
  }
});

test('a model passed over here still runs on a host, and is still passed over after a restart', async () => {
  const r = setup();
  await r.list();
  for (const end of [true, true, undefined]) r.turn(end);
  await r.lists.list('codex', 'ho_1');
  assert.equal(modelNow(r.adapters, { backend: 'codex', effort: 'medium', remote: { hostId: 'ho_1' } }, 'high'), 'gpt-9-astra');
  await r.lists.close();
  const again = r.open();
  r.adapters.models = again;
  assert.equal(r.now(), 'gpt-8-astra');
});

test('a list that changed, here or on a host, a changed CLI, or a try that answers ends it early; the same list doesn’t', async () => {
  for (const hostId of [null, 'ho_1']) {
    const key = hostId ? `codex@${hostId}` : 'codex';
    const passed = async () => {
      const r = setup('codex', { hostId });
      await r.list();
      for (const end of [true, true, undefined]) r.turn(end);
      r.cli.models = [...r.cli.models].reverse();
      await r.list();
      assert.equal(r.now(), 'gpt-8-astra', 'the same models in another order');
      return r;
    };
    const listed = await passed();
    listed.cli.models = [...listed.cli.models, 'gpt-9-luna'];
    await listed.list();
    assert.equal(listed.now(), 'gpt-9-astra');
    const tried = await passed();
    tried.lists.runs.record(key, 'gpt-9-astra', 'answered');
    assert.equal(tried.now(), 'gpt-9-astra');
  }
  const r = setup();
  await r.list();
  keepListsCurrent(r.rt, r.lists, { now: () => r.clock.at, stamp: async () => r.clock.cli });
  const starts = async () => {
    r.rt.bus.emit('turn.started', { backend: 'codex', hostId: null });
    for (let i = 0; i < 5; i++) await settle();
  };
  await starts();
  for (const end of [true, true, undefined]) r.turn(end);
  await starts();
  assert.equal(r.now(), 'gpt-8-astra');
  r.clock.cli = 'v2';
  await starts();
  assert.equal(r.now(), 'gpt-9-astra');
});

test('a Claude Code turn that another model answered doesn’t say the one asked for did', () => {
  const r = setup('claude-code');
  r.turn(undefined, { ranModel: 'claude-sonnet-9-1' });
  assert.deepEqual(r.lists.runs.of('claude-code'), {});
  r.turn(undefined, { ranModel: 'claude-opus-9-1' });
  assert.deepEqual(Object.keys(r.lists.runs.of('claude-code')), ['opus']);
});
