// The model a tool runs its agents on (tools/harness-model.mjs). Made-up ids from after today, so a test passes only when
// the model came from the list.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelFor } from '../tools/harness-model.mjs';

const lists =
  (/** @type {string[]} */ ...models) =>
  async () =>
    models;
const never = async () => assert.fail('a named model needs no list');

test('#2980 a tool’s tier is the newest model its harness lists, by its full id', async () => {
  assert.equal(await modelFor('claude-code', 'low', lists('claude-haiku-8-1', 'claude-haiku-9-2', 'claude-opus-9-9')), 'claude-haiku-9-2');
  assert.equal(await modelFor('codex', 'low', lists('gpt-9-luna', 'gpt-10-luna', 'gpt-10-astra')), 'gpt-10-luna');
  assert.equal(await modelFor('antigravity-cli', 'low', lists('gemini-9-hydrogen-high', 'gemini-9-hydrogen-medium')), 'gemini-9-hydrogen-medium');
});

test('#2980 a named model runs as it was given, and nothing is listed', async () => {
  for (const model of ['claude-opus-5-5', 'persona', 'sonnet']) assert.equal(await modelFor('claude-code', model, never), model);
});

test('#2980 with nothing listed, Claude Code’s short name runs, and another harness’s tool says to name a model', async () => {
  assert.equal(await modelFor('claude-code', 'medium', lists()), 'sonnet');
  await assert.rejects(modelFor('codex', 'low', lists()), /codex lists no model for its low tier\. Name one\./);
});
