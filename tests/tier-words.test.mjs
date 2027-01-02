// How a tier reads, and where a new agent starts (#2980; designs/architecture/model-tiers.md, “What the person sees” and
// “The tiers”). Ids here are ones no one has released, so a pass means the words came from the list.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agyArgs } from '../server/adapters/agy-args.mjs';
import { agyModel } from '../server/adapters/antigravity-cli.mjs';
import { modelOf } from '../server/adapters/setup.mjs';
import { chipModel, factsText, modelDefault, runsWith } from '../shared/agent-facts.mjs';
import { meantNow, readModel, shownModel, tierLine, tiersOffered } from '../shared/tier-words.mjs';

const CLAUDE = ['claude-opus-8-1', 'claude-sonnet-8', 'claude-haiku-7-9', 'claude-opus-7'];
const KIRO = ['auto', 'claude-haiku-7'];
const AGY = ['gemini-9-hydrogen-high', 'gemini-9-hydrogen-low'];

test('a new agent starts on its harness’s default tier, whatever it lists, and on Kiro’s own choice', () => {
  for (const listed of [null, [], CLAUDE]) assert.equal(modelDefault('claude-code', listed), 'high');
  assert.equal(modelDefault('codex', ['gpt-9-luna', 'auto']), 'high');
  assert.equal(modelDefault('antigravity-cli', AGY), 'medium');
  assert.equal(modelDefault('kiro-cli', KIRO), 'auto');
  assert.equal(modelDefault('kiro-cli', null), 'auto');
  assert.equal(modelDefault('kiro-cli', ['claude-haiku-7']), 'claude-haiku-7', 'one that no longer lists auto');
});

test('an agent with no model runs its harness’s own, and agy is given no model', () => {
  assert.deepEqual(
    ['claude-code', 'codex', 'kiro-cli', 'antigravity-cli'].map((backend) => modelOf({ backend })),
    ['opus', 'auto', 'auto', ''],
  );
  assert.equal(
    factsText(runsWith({}, { backend: 'antigravity-cli', model: '', effort: 'medium' }, {})),
    'Antigravity CLI · Antigravity CLI’s default · medium effort',
  );
  const args = agyArgs({ persona: { permissionMode: 'ask', tools: [] }, model: '', effort: null, prompt: 'hi' });
  assert.equal(args.includes('--model'), false);
  assert.equal(agyModel({ backend: 'antigravity-cli', model: '', setting: 'medium' }, AGY), '', 'a host that never listed isn’t given this computer’s');
});

test('a tier is shown by its family, and read back from it', () => {
  assert.equal(shownModel('claude-code', 'high', CLAUDE), 'Newest Opus');
  assert.equal(shownModel('codex', 'medium', ['gpt-9-terra']), 'Newest Terra', 'the family it means where Sol isn’t listed');
  assert.equal(shownModel('codex', 'medium', []), 'Newest Sol');
  assert.equal(shownModel('antigravity-cli', 'low', AGY), 'Newest Hydrogen');
  assert.equal(shownModel('claude-code', 'claude-opus-7', CLAUDE), 'claude-opus-7');
  for (const [text, model] of [
    ['Newest Opus', 'high'],
    [' newest haiku ', 'low'],
    ['opus', 'opus'],
    ['Newest Astra', 'Newest Astra'],
    [' claude-opus-7 ', 'claude-opus-7'],
  ])
    assert.equal(readModel('claude-code', text), model, text);
  assert.equal(readModel('codex', 'Newest Terra'), 'medium');
});

test('the suggestions offer Claude Code’s three always, and elsewhere only the tiers listed, with what each means now', () => {
  assert.deepEqual(tiersOffered('claude-code', CLAUDE, 'medium'), [
    { tier: 'high', name: 'Newest Opus', model: 'claude-opus-8-1' },
    { tier: 'medium', name: 'Newest Sonnet', model: 'claude-sonnet-8' },
    { tier: 'low', name: 'Newest Haiku', model: 'claude-haiku-7-9' },
  ]);
  // With ANTHROPIC_DEFAULT_OPUS_MODEL set, Claude Code leaves the row out.
  assert.deepEqual(tiersOffered('claude-code', ['claude-sonnet-8'], 'medium')[0], { tier: 'high', name: 'Newest Opus', model: null });
  assert.deepEqual(tiersOffered('kiro-cli', KIRO, 'medium'), [{ tier: 'low', name: 'Newest Haiku', model: 'claude-haiku-7' }]);
  assert.deepEqual(tiersOffered('antigravity-cli', AGY, 'max'), [{ tier: 'low', name: 'Newest Hydrogen', model: 'gemini-9-hydrogen-high' }]);
  assert.deepEqual(tiersOffered('codex', ['auto'], 'medium'), []);
});

test('the line says which model a tier means now, or what runs where its family isn’t listed', () => {
  const line = (/** @type {string} */ b, /** @type {string} */ m, /** @type {string[] | null} */ l) => tierLine(b, m, l, { effort: 'medium', where: 'here' });
  assert.equal(line('claude-code', 'high', CLAUDE), 'Newest Opus is Opus 8.1 here now.');
  assert.equal(line('claude-code', 'high', ['claude-sonnet-8']), null);
  assert.equal(line('kiro-cli', 'high', KIRO), 'No Opus is listed here, so this runs claude-haiku-7.');
  assert.equal(line('codex', 'high', ['auto']), 'No Astra is listed here, so this runs Codex’s default.');
  assert.equal(line('antigravity-cli', 'medium', ['claude-sonnet-8']), 'No Neon is listed here, so this runs Antigravity CLI’s default.');
  assert.equal(line('codex', 'high', null), null, 'while it’s being asked');
  assert.equal(line('codex', 'gpt-9-astra', ['gpt-9-astra']), null);
});

test('“Try it” tries the model the tier means now', () => {
  assert.equal(meantNow('claude-code', 'high', CLAUDE, 'medium'), 'opus');
  assert.equal(meantNow('antigravity-cli', 'low', AGY, 'low'), 'gemini-9-hydrogen-low');
  assert.equal(meantNow('codex', 'high', [], 'medium'), 'auto');
  assert.equal(meantNow('codex', 'gpt-7', [], 'medium'), 'gpt-7');
});

/** @param {any} se @param {any} [p] */
const facts = (se, p) => runsWith(se, { backend: 'claude-code', model: 'opus', modelTier: { tier: 'high', filled: 'opus' }, effort: 'medium', ...p }, {});

test('an agent’s row says its tier and the version that answered last', () => {
  const said = (/** @type {any} */ f) => [chipModel(f), factsText(f)];
  assert.deepEqual(said(facts({})), ['Newest Opus', 'Claude Code · Newest Opus · medium effort']);
  const ran = { lastModel: 'claude-opus-8-1', askedModel: 'opus', lastEffort: 'medium' };
  assert.deepEqual(said(facts(ran)), ['Newest Opus (8.1)', 'Claude Code · Newest Opus (claude-opus-8-1) · medium effort']);
  const sol = { backend: 'codex', model: 'gpt-8-terra', modelTier: { tier: 'medium', filled: 'gpt-8-terra' } };
  assert.equal(chipModel(facts({ lastModel: 'gpt-9-terra', askedModel: 'gpt-9-terra' }, sol)), 'Newest Terra (9)', 'a tier that moved');
  assert.equal(chipModel(facts({ lastModel: 'claude-sonnet-8-2', askedModel: 'sonnet' })), 'Newest Opus (Sonnet 8.2)', 'one it fell back to, by name');
});

test('a tier says it ran on another model only when it isn’t the one asked for', () => {
  const other = facts({ lastModel: 'claude-haiku-7-9', askedModel: 'opus', lastEffort: 'medium' });
  assert.equal(chipModel(other), 'Haiku 7.9, not Newest Opus');
  assert.equal(factsText(other), 'Claude Code · claude-haiku-7-9 · not the model you set: Newest Opus · medium effort');
  const live = { lastModel: 'claude-sonnet-8-2', liveProcess: { model: 'claude-sonnet-8-2', effort: 'medium' } };
  assert.equal(chipModel(facts(live)), 'Sonnet 8.2, Newest Opus next');
  assert.match(factsText(facts(live)), /after its running work: Newest Opus$/);
});
