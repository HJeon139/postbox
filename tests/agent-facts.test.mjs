// What an agent runs with, in words (#60): the model that answered its last turn, marked when it differs from
// the setting, and the effort. The top bar, the overview card and the menus read these.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGY_CAPABILITIES } from '../server/adapters/antigravity-cli.mjs';
import { DEFAULT_EFFORT, effortOf, modelOf } from '../server/adapters/setup.mjs';
import { BOILERPLATES } from '../server/seed.mjs';
import {
  applyBoilerplate,
  boilerplateUnavailable,
  chipEffort,
  chipModel,
  factsText,
  installNote,
  modelName,
  runsWith,
  sameModel,
  selectBackend,
  shortModel,
} from '../shared/agent-facts.mjs';

const config = { defaultEffort: DEFAULT_EFFORT };

test('a short model name only where the id is unambiguous', () => {
  assert.equal(shortModel('claude-opus-5-5'), 'Opus 5.5');
  assert.equal(shortModel('claude-sonnet-5-5'), 'Sonnet 5.5');
  assert.equal(shortModel('claude-fable-5-1'), 'Fable 5.1');
  // Anything else is shown as it is.
  assert.equal(shortModel('claude-sonnet-4-5-20250929'), 'claude-sonnet-4-5-20250929');
  assert.equal(shortModel('opus'), 'opus');
});

test('a setting with a context suffix or a family alias isn’t marked as a different model', () => {
  assert.equal(sameModel('claude-opus-5-5', 'claude-opus-5-5[1m]'), true);
  assert.equal(sameModel('claude-opus-5-5', 'opus'), true);
  assert.equal(sameModel('claude-opus-5-5', 'opus[1m]'), true);
  assert.equal(sameModel('claude-sonnet-5-5', 'opus'), false);
  assert.equal(sameModel('claude-sonnet-5-5', 'claude-opus-5-5'), false);
  const persona = { backend: 'claude-code', model: 'claude-opus-5-5[1m]', effort: 'medium' };
  const f = runsWith({ lastModel: 'claude-opus-5-5' }, persona, config);
  assert.equal(f.modelDiffers, false);
  assert.equal(chipModel(f), 'Opus 5.5');
});

test('#2119: Bedrock inference-profile IDs match the bare model that answers', () => {
  assert.equal(sameModel('claude-opus-5-5', 'global.anthropic.claude-opus-5-5[1m]'), true);
  assert.equal(sameModel('claude-opus-5-5', 'us.anthropic.claude-opus-5-5'), true);
  assert.equal(sameModel('claude-opus-5-5', 'eu.anthropic.claude-opus-5-5-v1:0[1m]'), true);
  assert.equal(sameModel('claude-opus-5-5', 'anthropic.claude-opus-5-5-v1:0'), true);
  assert.equal(sameModel('claude-opus-5-5', 'arn:aws:bedrock:us-east-1:123456789012:inference-profile/global.anthropic.claude-opus-5-5'), false);
  assert.equal(sameModel('gpt-5-v1:0', 'gpt-5-v2:0'), false);
  assert.equal(sameModel('global.anthropic.claude-opus-5-5', 'global.anthropic.claude-opus-5-5[1m]'), true);
  assert.equal(sameModel('claude-sonnet-5-5', 'global.anthropic.claude-opus-5-5[1m]'), false);
  assert.equal(shortModel('global.anthropic.claude-opus-5-5[1m]'), 'Opus 5.5');
  const persona = { backend: 'claude-code', model: 'global.anthropic.claude-opus-5-5[1m]', effort: 'medium' };
  const f = runsWith({ lastModel: 'claude-opus-5-5' }, persona, config);
  assert.equal(f.modelDiffers, false);
  assert.equal(chipModel(f), 'Opus 5.5');
  assert.ok(!factsText(f).includes('not the model you set'));
});

test('before its first turn, an agent shows the model and effort it’s set to', () => {
  const persona = { backend: 'claude-code', model: 'claude-sonnet-5-5', effort: 'high' };
  const se = {};
  const f = runsWith(se, persona, config);
  assert.deepEqual([f.model, f.answered, f.modelDiffers, f.effort, f.effortDiffers], ['claude-sonnet-5-5', false, false, 'high', false]);
  assert.equal(chipModel(f), 'Sonnet 5.5');
  assert.equal(chipEffort(f), 'high effort');
  assert.equal(factsText(f), 'Claude Code · claude-sonnet-5-5 · high effort');
});

test('the model that answered the last turn, marked in words when it isn’t the one set', () => {
  const persona = { backend: 'claude-code', model: 'claude-opus-5-5', effort: 'medium' };
  const se = { lastModel: 'claude-sonnet-5-5', lastEffort: 'medium' };
  const f = runsWith(se, persona, config);
  assert.equal(f.modelDiffers, true);
  assert.equal(chipModel(f), 'Sonnet 5.5, not Opus 5.5');
  assert.equal(factsText(f), 'Claude Code · claude-sonnet-5-5 · not the model you set: claude-opus-5-5 · medium effort');
  // The same model is not marked.
  const same = runsWith({ ...se, lastModel: 'claude-opus-5-5' }, persona, config);
  assert.equal(chipModel(same), 'Opus 5.5');
  assert.equal(factsText(same), 'Claude Code · claude-opus-5-5 · medium effort');
});

test('an effort changed since the last turn says both', () => {
  const se = { backend: 'claude-code', lastEffort: 'low' };
  const f = runsWith(se, { backend: 'claude-code', model: 'claude-opus-5-5', effort: 'xhigh' }, config);
  assert.equal(chipEffort(f), 'low effort, set to extra high');
  assert.equal(factsText(f), 'Claude Code · claude-opus-5-5 · low effort on the last turn, set to extra high');
});

test('the setting is what the server runs with: the persona, then the defaults, with no setting of the session’s own', () => {
  // A session that started on the mock, of a persona moved to a real backend, from before effort existed.
  const persona = { backend: 'claude-code', model: '' };
  const se = { backend: 'mock', personaSnapshot: { model: 'mock', effort: 'low' } };
  const f = runsWith(se, persona, config);
  assert.equal(f.mock, false);
  assert.ok(!f.mock && f.setModel === modelOf(persona) && f.setEffort === effortOf(persona));
});

test('a mock agent says it runs scripted replies, with no model or effort', () => {
  const f = runsWith({ backend: 'mock' }, { backend: 'mock', model: 'mock' }, config);
  assert.equal(f.mock, true);
  assert.equal(chipModel(f), '');
  assert.equal(chipEffort(f), '');
  assert.equal(factsText(f), 'Mock agent · scripted replies, not a model');
  // The persona’s backend decides, since a change to it reaches the session from its next turn.
  assert.equal(runsWith({ backend: 'mock' }, { backend: 'claude-code', model: 'claude-opus-5-5' }, config).mock, false);
  assert.equal(runsWith({ backend: 'claude-code' }, { backend: 'mock' }, config).mock, true);
  // A deleted persona falls back to the session’s.
  assert.equal(runsWith({ backend: 'mock' }, undefined, config).mock, true);
});

test('the overview says how to install Claude Code only when Postbox looked for it and didn’t find it', () => {
  const missing = { realBackends: true, versions: { claudeCode: null } };
  // Nothing real to run on: the agents run on the mock.
  assert.match(installNote({ ...missing, adapters: ['mock'] }) ?? '', /run on the mock until it is: scripted replies, not a model/);
  // Another backend is here without it.
  assert.match(installNote({ ...missing, adapters: ['mock', 'kiro-cli'] }) ?? '', /run on the other backends here or the mock until it is/);
  // Installed, or not looked for (--demo, POSTBOX_BACKENDS=mock): no line.
  assert.equal(installNote({ realBackends: true, versions: { claudeCode: '2.1.296' }, adapters: ['mock', 'claude-code'] }), null);
  assert.equal(installNote({ realBackends: false, versions: { claudeCode: null }, adapters: ['mock'] }), null);
  assert.equal(installNote({}), null);
});

test('#208: a Claude Code too old to keep a memory per agent says so in the overview', () => {
  const at = (claudeCode) => installNote({ realBackends: true, versions: { claudeCode }, adapters: ['mock', 'claude-code'] });
  // autoMemoryDirectory came in 2.1.74 (Claude Code’s CHANGELOG): before it, agents in a project share one memory.
  assert.match(at('2.1.73 (Claude Code)') ?? '', /Claude Code 2\.1\.73 keeps one memory for every agent in a project\. Update it to 2\.1\.74 or later/);
  assert.equal(at('2.1.74 (Claude Code)'), null);
  assert.equal(at('2.1.310'), null);
});

test('#120 L6: a Codex agent set to auto, or to a Claude model it ignores, reads as Codex’s default, never a Claude model', () => {
  const config = { defaultEffort: DEFAULT_EFFORT };
  for (const model of ['auto', 'claude-opus-5-5']) {
    const f = runsWith({}, { backend: 'codex', model, effort: 'medium' }, config);
    assert.equal(chipModel(f), 'Codex’s default');
    assert.equal(factsText(f), 'Codex · Codex’s default · medium effort');
  }
  // The model that answered is whichever Codex picked, so it isn’t marked as different from the default.
  const answered = runsWith({ lastModel: 'gpt-5.5' }, { backend: 'codex', model: 'auto', effort: 'medium' }, config);
  assert.equal(answered.modelDiffers, false);
  assert.equal(chipModel(answered), 'gpt-5.5');
  // A model Codex names is shown as it is, and on Claude Code a Claude model keeps its short name.
  assert.equal(modelName('codex', 'gpt-5.5'), 'gpt-5.5');
  assert.equal(modelName('claude-code', 'claude-opus-5-5'), 'Opus 5.5');
});

test('picking the Gemini boilerplate starts on what a new Antigravity agent does, and a generic one restores the default', () => {
  const gemini = BOILERPLATES.find((b) => b.id === 'bp-gemini');
  const critic = BOILERPLATES.find((b) => b.id === 'bp-critic');
  const st = { bp: 'bp-critic', backend: 'claude-code', model: 'high', effort: DEFAULT_EFFORT, instructions: '', description: '', tools: new Set() };
  const adapters = ['claude-code', 'antigravity-cli', 'mock'];
  for (const models of [undefined, ['claude-sonnet-4-6', 'gemini-9-neon-low'], ['gpt-oss-120b-medium']]) {
    applyBoilerplate(st, gemini, { ...config, adapters, backends: { 'antigravity-cli': { ...AGY_CAPABILITIES, ...(models ? { models } : {}) } } });
    assert.deepEqual([st.bp, st.backend, st.model, st.effort], ['bp-gemini', 'antigravity-cli', 'medium', DEFAULT_EFFORT]);
  }
  assert.deepEqual([...st.tools], ['shell', 'web.fetch']);
  applyBoilerplate(st, critic, { ...config, adapters, backends: { 'antigravity-cli': AGY_CAPABILITIES } });
  assert.deepEqual([st.bp, st.backend, st.model, st.effort], ['bp-critic', 'claude-code', 'high', DEFAULT_EFFORT]);
});

test('unavailable backend boilerplates are disabled with a reason, and switching backend by hand resets incompatible models', () => {
  const gemini = BOILERPLATES.find((b) => b.id === 'bp-gemini');
  const st = { bp: 'bp-critic', backend: 'claude-code', model: 'high', effort: DEFAULT_EFFORT, instructions: '', description: '', tools: new Set() };
  // Without antigravity-cli installed, the boilerplate is unavailable and doesn’t apply onto Claude.
  assert.equal(boilerplateUnavailable(gemini, { adapters: ['claude-code', 'mock'] }), 'Antigravity CLI not on this computer');
  assert.equal(applyBoilerplate(st, gemini, { ...config, adapters: ['claude-code', 'mock'] }), false);
  assert.deepEqual([st.backend, st.model], ['claude-code', 'high']);
  // Picking Gemini and then switching Runs on to Claude Code by hand gives Claude Code’s own default.
  const agy = { ...AGY_CAPABILITIES, models: ['gemini-9-neon-low'] };
  const cfg = { ...config, adapters: ['claude-code', 'antigravity-cli', 'kiro-cli', 'mock'], backends: { 'antigravity-cli': agy } };
  applyBoilerplate(st, gemini, cfg);
  selectBackend(st, 'claude-code', cfg);
  assert.deepEqual([st.backend, st.model, st.effort], ['claude-code', 'high', DEFAULT_EFFORT]);
  // A model they typed stays on a backend with no reported catalog, unless the last backend listed it.
  const typed = { model: 'claude-sonnet-5-5', modelDefaulted: false, effort: 'high' };
  Object.assign(st, typed);
  selectBackend(st, 'kiro-cli', cfg);
  assert.deepEqual([st.backend, st.model, st.effort], ['kiro-cli', 'claude-sonnet-5-5', 'high']);
  Object.assign(st, typed, { backend: 'antigravity-cli', model: 'gemini-9-neon-low' });
  selectBackend(st, 'kiro-cli', cfg);
  assert.deepEqual([st.backend, st.model, st.effort], ['kiro-cli', 'auto', DEFAULT_EFFORT]);
  // A tier they chose stays: every backend has one.
  Object.assign(st, { backend: 'claude-code', model: 'low', modelDefaulted: false });
  selectBackend(st, 'antigravity-cli', cfg);
  assert.deepEqual([st.backend, st.model, st.modelDefaulted], ['antigravity-cli', 'low', false]);
  // A backend without a reported catalog (such as kiro-cli) keeps its own custom model when re-selected.
  Object.assign(st, { backend: 'kiro-cli', model: 'gpt-5.6-terra' });
  selectBackend(st, 'kiro-cli', cfg);
  assert.equal(st.model, 'gpt-5.6-terra');
});
