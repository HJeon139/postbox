import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BOILERPLATES } from '../server/seed.mjs';
import { applyBoilerplate } from '../shared/agent-facts.mjs';

test('choosing GPT replaces a Claude model with what a new Codex agent starts on, listed or not', () => {
  const draft = { backend: 'claude-code', model: 'claude-example', handle: 'helper', permissionMode: 'ask' };
  applyBoilerplate(
    draft,
    BOILERPLATES.find((b) => b.id === 'bp-gpt'),
    { adapters: ['codex'], backends: { codex: { models: ['gpt-example'] } } },
  );
  assert.equal(draft.backend, 'codex');
  assert.deepEqual([draft.model, draft.modelDefaulted], ['high', true]);
  assert.equal(draft.handle, 'helper');
  assert.equal(draft.permissionMode, 'ask');
  applyBoilerplate(
    draft,
    BOILERPLATES.find((b) => b.id === 'bp-critic'),
  );
  assert.equal(draft.backend, 'mock');
});

/** A boilerplate the person saved from a persona (seed.mjs, toBoilerplate). */
const saved = (backend, model) => ({ id: 'bp_saved1', name: '@mine', description: '', instructions: '', tools: [], backend, model });
const sheet = () => ({ backend: 'claude-code', model: 'claude-opus-5-5', effort: 'medium', tools: new Set() });

test('#1305 a boilerplate the person saved starts on its own model, though its backend doesn’t list it', () => {
  const st = sheet();
  const config = { adapters: ['claude-code', 'codex'], backends: { codex: { models: ['gpt-6.1-sol', 'auto'] } } };
  applyBoilerplate(st, saved('codex', 'my-gateway/gpt-custom'), config);
  assert.deepEqual([st.backend, st.model], ['codex', 'my-gateway/gpt-custom']);
});

test('a saved boilerplate on a tier starts on it, at the effort it keeps, and a generic one after it restores the default', () => {
  const st = sheet();
  const config = { adapters: ['claude-code', 'antigravity-cli'], backends: { 'antigravity-cli': { models: ['gemini-9-neon-low'] } } };
  applyBoilerplate(st, { ...saved('antigravity-cli', 'x'), modelTier: { tier: 'low', filled: 'x' }, effort: 'high' }, config);
  assert.deepEqual([st.model, st.modelDefaulted, st.effort], ['low', false, 'high']);
  applyBoilerplate(
    st,
    BOILERPLATES.find((b) => b.id === 'bp-critic'),
    config,
  );
  assert.deepEqual([st.backend, st.model, st.effort], ['claude-code', 'high', 'medium']);
});

test('#1305 every boilerplate Postbox ships says it’s Postbox’s own, and one saved from a persona doesn’t', async () => {
  const { toBoilerplate } = await import('../server/seed.mjs');
  for (const b of BOILERPLATES) assert.equal(b.builtIn, true, b.id);
  assert.equal(toBoilerplate({ handle: 'mine', description: '', instructions: '', tools: [], backend: 'codex', model: 'gpt-6' }).builtIn, undefined);
});
