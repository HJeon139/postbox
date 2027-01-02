// A tier becomes the newest model a harness has of it (#2980; designs/architecture/model-tiers.md, “The tiers”). The
// versions here are ones no one has released, so a test passes only if the model came from the list.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { windowFor } from '../server/adapters/context-usage.mjs';
import { smallModel } from '../server/child-small.mjs';
import { familyModel } from '../server/model-family.mjs';
import { tierModel } from '../server/model-tiers.mjs';

/** A harness that lists `models`, or can’t list. @param {string[] | null} models */
const lists = (models) =>
  /** @type {any} */ ({
    adapters: {
      models: {
        list: async () => {
          if (!models) throw new Error('not listed');
          return { models };
        },
      },
    },
  });

/** @param {string} backend @param {string[] | null} models @param {string} tier @param {string} [effort] */
const pick = (backend, models, tier, effort) => tierModel(lists(models), backend, {}, /** @type {any} */ (tier), effort);

const CODEX = ['gpt-9-astra', 'gpt-9.2-astra', 'gpt-8-sol', 'gpt-9-terra', 'gpt-8.5-luna', 'auto'];

test('Claude Code gets its own short name, which needs no list, so a tier is current on the first turn after an update', async () => {
  for (const models of [['claude-opus-7-1'], ['us.anthropic.claude-opus-7-1-v1:0'], [], null]) {
    assert.equal(await pick('claude-code', models, 'high'), 'opus');
    assert.equal(await pick('claude-code', models, 'medium'), 'sonnet');
    assert.equal(await pick('claude-code', models, 'low'), 'haiku');
  }
});

test('elsewhere a tier is the newest version its harness lists of the family', async () => {
  assert.equal(await pick('codex', CODEX, 'high'), 'gpt-9.2-astra');
  assert.equal(await pick('codex', CODEX, 'medium'), 'gpt-8-sol', 'Sol comes before a newer Terra');
  assert.equal(await pick('codex', ['gpt-9-terra', 'gpt-9-luna'], 'medium'), 'gpt-9-terra', 'Terra where there’s no Sol');
  assert.equal(await pick('codex', CODEX, 'low'), 'gpt-8.5-luna');
  assert.equal(await pick('kiro-cli', ['auto', 'claude-sonnet-8', 'claude-sonnet-8-1', 'claude-haiku-7'], 'medium'), 'claude-sonnet-8-1');
});

test('a tier the harness doesn’t list is the next lower one, never a higher one', async () => {
  assert.equal(await pick('kiro-cli', ['claude-sonnet-8', 'claude-haiku-7'], 'high'), 'claude-sonnet-8');
  assert.equal(await pick('codex', ['gpt-9-astra', 'gpt-9-sol'], 'low'), null);
  assert.equal(await pick('antigravity-cli', ['gemini-9-carbon-high'], 'medium'), null);
});

test('a harness that lists none of the families, or can’t list, or isn’t one Postbox knows, gives no model', async () => {
  for (const models of [['gpt-oss'], [], null]) assert.equal(await pick('codex', models, 'high'), null);
  assert.equal(await pick('mock', ['claude-opus-7'], 'high'), null);
});

test('where ids name their effort, a tier picks the id of the effort asked, and above high the highest listed', async () => {
  const neon = ['low', 'medium', 'high', 'xhigh'].map((e) => `gemini-9-neon-${e}`);
  const carbon = ['low', 'medium', 'high'].map((e) => `gemini-9-carbon-${e}`);
  const all = [...neon, ...carbon];
  for (const e of ['low', 'medium', 'high', 'xhigh']) assert.equal(await pick('antigravity-cli', all, 'medium', e), `gemini-9-neon-${e}`);
  assert.equal(await pick('antigravity-cli', all, 'medium', 'max'), 'gemini-9-neon-xhigh');
  for (const e of ['xhigh', 'max']) assert.equal(await pick('antigravity-cli', all, 'high', e), 'gemini-9-carbon-high');
  assert.equal(await pick('antigravity-cli', ['gemini-9-neon-high', 'gemini-9-neon-medium'], 'medium', 'low'), 'gemini-9-neon-medium');
});

test('Antigravity’s orchestrator ids, which pair two models, are no tier’s', async () => {
  assert.equal(await pick('antigravity-cli', ['gemini-pro-orchestrator-neon', 'gemini-9-neon-high'], 'medium', 'high'), 'gemini-9-neon-high');
  assert.equal(await pick('antigravity-cli', ['gemini-pro-orchestrator-neon'], 'medium'), null);
});

test('small is the low tier: Helium before Hydrogen on Antigravity', async () => {
  const agy = lists(['gemini-9-hydrogen-low', 'gemini-8-helium-high', 'gemini-8-helium-low']);
  assert.equal(await smallModel(agy, 'antigravity-cli', {}), 'gemini-8-helium-low');
  assert.equal(await smallModel(lists(['gemini-9-hydrogen-low']), 'antigravity-cli', {}), 'gemini-9-hydrogen-low');
  assert.equal(await smallModel(lists(null), 'claude-code', {}), 'haiku', 'with no list');
});

test('a context suffix, a date or a provider’s revision isn’t read as a version', async () => {
  const newest = (/** @type {string[]} */ models) => familyModel(lists(models), 'claude-code', {}, [['opus']], 'high');
  assert.equal(await newest(['claude-opus-7-1[1m]', 'claude-opus-7-1']), 'claude-opus-7-1');
  assert.equal(await newest(['claude-opus-7-20270101', 'claude-opus-7-1']), 'claude-opus-7-1');
  assert.equal(await newest(['us.anthropic.claude-opus-7-v9:0', 'us.anthropic.claude-opus-7-1-20270101-v1:0']), 'us.anthropic.claude-opus-7-1-20270101-v1:0');
});

test('Claude Code’s short names have their family’s window before a turn names the model', () => {
  for (const name of ['opus', 'sonnet', 'haiku']) assert.equal(windowFor(name), windowFor('claude-opus-7'), name);
});
