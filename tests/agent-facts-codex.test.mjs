// A backend-selected Codex model is named honestly without suppressing explicit model mismatches.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { turnFacts } from '../server/adapters/guide.mjs';
import { chipModel, factsText, modelName, runsWith } from '../shared/agent-facts.mjs';

const config = {};
/** What Postbox filled in for an agent on any backend, before Codex offered `auto`. */
const CLAUDE = 'claude-opus-5-5';

test('Codex’s unoffered runtime fallback is labeled as its default before the first answer', () => {
  const persona = { backend: 'codex', model: CLAUDE };
  const facts = runsWith({}, persona, config);
  assert.equal(modelName(facts.backend, facts.setModel), 'Codex’s default');
  assert.equal(chipModel(facts), 'Codex’s default');
  assert.ok(!factsText(facts).includes(CLAUDE));
  const guide = turnFacts({ persona, handles: [] });
  assert.match(guide, /Postbox has you set to Codex · Codex’s default/);
  assert.ok(!guide.includes(CLAUDE));
});

test('an actual Codex model is not a mismatch with its backend default', () => {
  for (const model of [CLAUDE, '']) {
    const facts = runsWith({ lastModel: 'gpt-example' }, { backend: 'codex', model }, config);
    assert.equal(facts.modelDiffers, false);
    assert.equal(chipModel(facts), 'gpt-example');
  }
});

test('explicit Codex models and Claude’s empty-model fallback still detect mismatches', () => {
  assert.equal(runsWith({ lastModel: 'gpt-other' }, { backend: 'codex', model: 'gpt-example' }, config).modelDiffers, true);
  assert.equal(runsWith({ lastModel: 'claude-sonnet-5-5' }, { backend: 'claude-code', model: '' }, config).modelDiffers, true);
});

test('a Sonnet model inherited by Codex uses the same default status as its requests', () => {
  const persona = { backend: 'codex', model: 'claude-sonnet-5-5' };
  assert.equal(chipModel(runsWith({}, persona, config)), 'Codex’s default');
  assert.ok(!turnFacts({ persona, handles: [] }).includes(persona.model));
  assert.equal(runsWith({ lastModel: 'gpt-example' }, persona, config).modelDiffers, false);
});
