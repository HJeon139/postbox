// An agent set to a tier (#2980; designs/architecture/model-tiers.md, “What is stored” and “When an agent moves”): the
// model is worked out as each process starts, and one someone named never moves. Ids here are ones no one has released.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { runsOn } from '../server/child-harness.mjs';
import { liveHooks } from '../server/live-process.mjs';
import { endLiveProcess } from '../server/live-stop.mjs';
import { ModelRuns } from '../server/model-runs.mjs';
import { updatePersonaGuarded } from '../server/narrow-save.mjs';
import { toBoilerplate } from '../server/seed.mjs';
import { adapterContext } from '../server/turn-context.mjs';
import { reportCallbacks } from '../server/turn-reports.mjs';
import { applyBoilerplate, factsText, runsWith } from '../shared/agent-facts.mjs';
import { tierOf } from '../shared/model-setting.mjs';
import { ScriptedAdapter, settle, setup } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A room with Codex, Claude Code and Kiro beside the mock, each listing what `lists` says. */
function room() {
  const r = setup();
  const lists = /** @type {Record<string, string[]>} */ ({ codex: ['gpt-8-astra', 'gpt-8-sol', 'auto'], 'kiro-cli': ['auto', 'claude-haiku-7'] });
  const adapters = Object.fromEntries(
    ['codex', 'claude-code', 'kiro-cli'].map((name) => {
      const a = Object.assign(new ScriptedAdapter(), { name, rt: r.rt, capabilities: { remote: { stdin: 'held' } } });
      r.rt.adapters.register(a);
      return [name, a];
    }),
  );
  const last = (/** @type {string} */ b, /** @type {string | null} */ host) => lists[host ? `${b}@${host}` : b] ?? [];
  r.rt.adapters.models = /** @type {any} */ ({ last, list: async (/** @type {string} */ b, /** @type {any} */ h) => ({ models: last(b, h) }) });
  /** An agent in the room, and its session. @param {any} spec */
  const agent = (spec) => {
    const p = r.rt.createPersona({ backend: 'codex', ...spec });
    return { p, se: r.rt.ensureSession(r.t.id, p.id) };
  };
  const stored = (/** @type {any} */ a) => r.store.pending.persona(a.p.id);
  const runs = (/** @type {any} */ a) => r.rt.personas.forSession(r.store.pending.session(a.se.id)).model;
  return { ...r, lists, adapters, agent, stored, runs };
}

test('an agent set to a tier keeps the tier and what it meant, which an older Postbox runs', () => {
  const r = room();
  const codex = r.agent({ handle: 'gpt', model: 'high' });
  assert.deepEqual([codex.p.model, codex.p.modelTier], ['gpt-8-astra', { tier: 'high', filled: 'gpt-8-astra' }]);
  const claude = r.agent({ handle: 'claude', backend: 'claude-code', model: 'medium' });
  assert.deepEqual([claude.p.model, claude.p.modelTier], ['sonnet', { tier: 'medium', filled: 'sonnet' }]);
  r.lists.codex = [];
  assert.equal(r.agent({ handle: 'never', model: 'high' }).p.model, 'auto', 'the harness’s own, where it has never listed');
});

test('a list that gains a newer model moves the agent at its next turn, and one a person named stays', async () => {
  const r = room();
  const tier = r.agent({ handle: 'gpt', model: 'high' });
  const named = r.agent({ handle: 'pin', model: 'gpt-8-astra' });
  /** @type {string[]} */
  const ran = [];
  r.adapters.codex.next = [1, 2, 3, 4].map(() => async (/** @type {any} */ c) => {
    ran.push(c.persona.model);
    c.text('Done.');
  });
  const ask = async (/** @type {string} */ text) => {
    r.rt.sendMessage(r.t.id, { text });
    await settle(r.rt);
  };
  await ask('@gpt one');
  r.lists.codex = ['gpt-9-astra', 'gpt-8-astra', 'auto'];
  await ask('@gpt two');
  await ask('@pin one');
  assert.deepEqual(ran, ['gpt-8-astra', 'gpt-9-astra', 'gpt-8-astra']);
  assert.equal(r.stored(tier).model, 'gpt-8-astra', 'what’s stored doesn’t change as it moves');
  assert.equal(tierOf(r.stored(named)), null);
});

test('a tier is looked up where the agent runs', () => {
  const r = room();
  const { p, se } = r.agent({ handle: 'gpt', model: 'high' });
  r.lists['codex@ho_1'] = ['gpt-9-astra'];
  r.store.emit('persona', { ...p, remote: { hostId: 'ho_1', path: '/w' } });
  assert.equal(r.rt.personas.forSession(se).model, 'gpt-9-astra');
});

test('naming a model ends the tier, even the one the tier means now, and a tier can be set again', () => {
  const r = room();
  const a = r.agent({ handle: 'gpt', model: 'high' });
  r.rt.personas.update(a.p.id, { model: 'gpt-8-astra' });
  assert.deepEqual(r.stored(a).modelTier, { tier: 'named' });
  r.lists.codex = ['gpt-9-astra'];
  assert.equal(r.runs(a), 'gpt-8-astra');
  r.rt.personas.update(a.p.id, { model: 'medium' });
  assert.equal(tierOf(r.stored(a)), 'medium');
  r.rt.personas.update(a.p.id, { description: 'Other words', modelTier: { tier: 'high', filled: 'x' } });
  assert.equal(tierOf(r.stored(a)), 'medium', 'a change of other fields leaves it, and no one sends the field itself');
});

test('a model named in an older Postbox wins, and another harness takes the tier along', () => {
  const r = room();
  const a = r.agent({ handle: 'gpt', model: 'high' });
  r.store.emit('persona', { ...r.stored(a), model: 'gpt-8-sol' }); // what an older version writes: it keeps the field
  assert.equal(r.runs(a), 'gpt-8-sol');
  const b = r.agent({ handle: 'two', model: 'high' });
  r.rt.personas.update(b.p.id, { backend: 'claude-code' });
  assert.deepEqual([r.stored(b).model, tierOf(r.stored(b))], ['opus', 'high']);
});

test('a tier the harness doesn’t list runs the next lower one, and none at all the harness’s own', () => {
  const r = room();
  const a = r.agent({ handle: 'kiro', backend: 'kiro-cli', model: 'high' });
  assert.equal(r.runs(a), 'claude-haiku-7');
  r.lists['kiro-cli'] = ['auto', 'glm-9'];
  assert.equal(r.runs(a), 'auto');
});

/** A process of the agent’s that outlived its turn, which ran on the tier’s model. @param {ReturnType<typeof room>} r @param {any} a */
function livesOn(r, a) {
  const turn = /** @type {any} */ ({ sessionId: a.se.id, model: r.runs(a) });
  liveHooks(r.rt, turn, /** @type {any} */ ({}), { adapter: r.adapters.codex, persona: r.stored(a) }).outlives();
  r.rt.sessions.update(a.se.id, { lastModel: turn.model, lastEffort: 'medium', askedModel: turn.model });
}

test('while a process runs on, the tier is the model it started with; a changed setting is not', () => {
  const r = room();
  const a = r.agent({ handle: 'gpt', model: 'high' });
  livesOn(r, a);
  r.lists.codex = ['gpt-9-astra', 'gpt-9-sol'];
  assert.equal(r.runs(a), 'gpt-8-astra', 'so a message still enters it');
  const elsewhere = { ...r.stored(a), backend: 'claude-code', model: 'opus', modelTier: { tier: 'high', filled: 'opus' } };
  assert.equal(r.rt.personas.forSession(r.store.pending.session(a.se.id), () => elsewhere).model, 'opus', 'not the old harness’s model');
  r.rt.personas.update(a.p.id, { model: 'medium' });
  assert.equal(r.runs(a), 'gpt-9-sol', 'so a message waits for the next process');
  const facts = /** @type {any} */ (runsWith(r.store.pending.session(a.se.id), r.stored(a), {}));
  assert.deepEqual([facts.nextModel, facts.modelDiffers], [true, false]);
});

test('a process’s exit forgets what it reported only if the setting changed, not the tier’s model', () => {
  for (const changed of [false, true]) {
    const r = room();
    const a = r.agent({ handle: 'gpt', model: 'high' });
    livesOn(r, a);
    r.lists.codex = ['gpt-9-astra', 'gpt-9-sol'];
    if (changed) r.rt.personas.update(a.p.id, { model: 'medium' });
    endLiveProcess(r.rt, a.se.id);
    const se = r.store.pending.session(a.se.id);
    assert.deepEqual([se.liveProcess, se.lastModel], [null, changed ? null : 'gpt-8-astra']);
  }
});

test('a tier that moved is not “not the model you set”, and a harness that ran another model still is', async () => {
  const r = room();
  const a = r.agent({ handle: 'gpt', model: 'high' });
  const answers = async (/** @type {string} */ model) => {
    r.adapters.codex.next.push(async (/** @type {any} */ c) => {
      c.reported({ model });
      c.text('Done.');
    });
    r.rt.sendMessage(r.t.id, { text: '@gpt go' });
    await settle(r.rt);
    return factsText(runsWith(r.store.pending.session(a.se.id), r.stored(a), {}));
  };
  assert.doesNotMatch(await answers('gpt-8-astra'), /not the model/);
  r.lists.codex = ['gpt-9-astra'];
  const before = factsText(runsWith(r.store.pending.session(a.se.id), r.stored(a), {}));
  assert.doesNotMatch(before, /not the model/, 'the list moved, and no turn has run since');
  assert.doesNotMatch(await answers('gpt-9-astra'), /not the model/);
  assert.match(await answers('gpt-9-mini'), /gpt-9-mini · not the model you set: Newest Astra/);
});

test('a host turn attached again has no model to read its answer against, since the tier may have moved since', async () => {
  const r = room();
  const a = r.agent({ handle: 'gpt', model: 'high' });
  const turn = /** @type {any} */ ({ sessionId: a.se.id, model: 'gpt-8-astra', asked: { message: { attach: 'turn_1' } } });
  reportCallbacks(r.rt, turn, () => true).reported({ model: 'gpt-7-astra' });
  const se = r.store.pending.session(a.se.id);
  assert.deepEqual([se.lastModel, se.askedModel], ['gpt-7-astra', null]);
  assert.equal(turn.ranModel, 'gpt-7-astra', 'kept on the turn too, for model-runs.mjs');
  assert.doesNotMatch(factsText(runsWith(se, r.stored(a), {})), /not the model/);
});

test('how a turn ended is kept for the model it ran on, though its tier moved as it ran', async () => {
  const r = room();
  r.agent({ handle: 'gpt', model: 'high' });
  r.lists.codex = ['gpt-9-astra'];
  const runs = new ModelRuns({ file: join(tempDir('pb-tier-runs-'), 'model-runs.json') });
  runs.listen(r.rt);
  r.adapters.codex.next = [
    async (/** @type {any} */ c) => {
      r.lists.codex = ['gpt-10-astra'];
      c.text('Done.');
    },
  ];
  r.rt.sendMessage(r.t.id, { text: '@gpt go' });
  await settle(r.rt);
  assert.deepEqual(Object.keys(runs.of('codex', null)), ['gpt-9-astra']);
  runs.close();
});

test('a temporary agent starts on its parent’s tier, or its exact model, and small is the low tier', () => {
  const r = room();
  const high = r.rt.personas.forSession(r.agent({ handle: 'gpt', model: 'high', effort: 'low' }).se);
  assert.equal(runsOn('codex', high, undefined, null, 'gpt-8-astra').model, 'high');
  const pin = r.rt.personas.forSession(r.agent({ handle: 'pin', model: 'gpt-8-astra' }).se);
  assert.equal(runsOn('codex', pin).model, 'gpt-8-astra');
  assert.equal(runsOn('codex', high, 'gpt-8-sol').model, 'gpt-8-sol', 'a named model wins');
  assert.deepEqual(runsOn('codex', high, 'small', 'gpt-8-luna'), { model: 'low', effort: 'low' });
  const child = r.rt.personas.create({ handle: 'kid', backend: 'codex', model: 'high' }, { by: 'se_x', parent: high.id });
  assert.equal(tierOf(child), 'high');
  r.rt.personas.unmarkChild(child.id);
  assert.equal(tierOf(r.store.pending.persona(child.id)), 'high', 'kept as it becomes a room agent');
});

test('an agent’s form saves a tier, and changing another setting or its harness keeps it', () => {
  const r = room();
  const { p } = r.agent({ handle: 'gpt', model: 'gpt-7' });
  const saved = (/** @type {any} */ body) => tierOf(updatePersonaGuarded(r.rt, p.id, body));
  assert.equal(saved({ model: 'high' }), 'high');
  assert.equal(saved({ description: 'Writes.' }), 'high');
  assert.equal(saved({ backend: 'claude-code' }), 'high');
  assert.equal(r.store.pending.persona(p.id).model, 'opus');
  assert.equal(saved({ model: 'opus' }), null, 'a name the person typed');
});

test('a boilerplate saved from an agent on a tier starts a new agent on the tier', () => {
  const r = room();
  const b = toBoilerplate(r.agent({ handle: 'gpt', model: 'high' }).p);
  assert.equal(b.model, 'gpt-8-astra', 'what an older Postbox starts it on');
  const st = /** @type {any} */ ({});
  applyBoilerplate(st, b, { adapters: ['codex'], backends: { codex: { models: ['gpt-9-astra'] } } });
  assert.equal(st.model, 'high');
});

test('everything in a turn reads the one model: its context’s persona and the turn’s own record', () => {
  const r = room();
  const a = r.agent({ handle: 'gpt', model: 'high' });
  const turn = /** @type {any} */ ({ sessionId: a.se.id, threadId: r.t.id, abort: new AbortController(), steps: [], allowOnce: [] });
  assert.equal(adapterContext(r.rt, a.se, turn).persona.model, 'gpt-8-astra');
  assert.equal(turn.model, 'gpt-8-astra');
});
