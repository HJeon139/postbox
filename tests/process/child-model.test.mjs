// The model an agent names for a temporary one (#1614, server/child-model.mjs): one its harness doesn’t have starts
// nothing, and the answer says what to name instead; one that fails as it starts tells its parent why. In a room on
// 16 December 2026, an agent on Claude Code started two there on a GPT and a Qwen model, which could never answer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLAUDE_CODE_CAPABILITIES } from '../../server/adapters/claude-code-remote.mjs';
import { CODEX_CAPABILITIES } from '../../server/adapters/codex-remote.mjs';
import { sessionOf, setup, start, until } from './child-room.mjs';

const CLAUDE = ['claude-opus-5-5', 'claude-haiku-4-5-20251001'];
const GPT = ['gpt-6-astra', 'auto'];

/** A room on Claude Code with Codex here too, whose harnesses list `lists`. @param {Record<string, any>} [lists]  a backend’s list, or the error it gives */
function room(lists = { 'claude-code': { models: CLAUDE }, codex: { models: GPT } }) {
  const harnesses = { 'claude-code': { ...CLAUDE_CODE_CAPABILITIES, models: CLAUDE }, codex: { ...CODEX_CAPABILITIES, models: GPT } };
  const r = setup({ harnesses });
  /** @type {any} */ (r.rt).adapters.models = {
    list: async (/** @type {string} */ backend) => {
      if (lists[backend] instanceof Error) throw lists[backend];
      return lists[backend];
    },
    last: (/** @type {string} */ backend) => lists[backend]?.models ?? [],
  };
  return r;
}

/** What start_agent answers. @param {any} r @param {any} args */
async function asked(r, args) {
  const said = start(r, 'Go', args);
  await until(() => said.message, 'the answer');
  return said;
}

test('a model of another harness starts nothing, and the agent is told which harness has it', async () => {
  const r = room();
  const said = await asked(r, { model: 'gpt-6-astra' });
  assert.equal(said.ok, false);
  assert.match(said.message, /Claude Code has no model “gpt-6-astra”.*Codex has it: name `harness` codex too/);
  assert.equal(r.child(), undefined);
});

test('a model no harness here has starts nothing, and the agent is told what there is', async () => {
  const r = room();
  const said = await asked(r, { model: 'qwen3' });
  assert.equal(said.ok, false);
  assert.match(said.message, /Claude Code has no model “qwen3”/);
  assert.match(said.message, /claude-opus-5-5, claude-haiku-4-5-20251001/);
  assert.match(said.message, /To use another harness’s model, name `harness` too: codex\./);
  assert.match(said.message, /Leave `model` out/);
  const other = await asked(room(), { harness: 'codex', model: 'claude-opus-5-5' });
  assert.match(other.message, /Codex has no model “claude-opus-5-5”/);
});

test('a model its harness takes starts one: listed, its short name, its dated one, or one that has answered there', async () => {
  const ran = { 'us.anthropic.claude-opus-5-5': { ended: 'answered', at: 1 } };
  const r = room({ 'claude-code': { models: CLAUDE, ran } });
  for (const model of [
    'claude-opus-5-5',
    'claude-opus-5-5[1m]',
    'opus',
    'claude-haiku-4-5',
    'claude-opus-5-5-20260901',
    'us.anthropic.claude-opus-5-5',
    'small',
  ]) {
    const said = await asked(r, { model });
    assert.equal(said.ok, true, `${model}: ${said.message}`);
    await r.gone();
    await until(() => !r.rt.turns.has(sessionOf(r, 'planner').id), 'its turn to end');
  }
});

test('a harness under another name, or an option of the wrong type, starts nothing; an extra that changes nothing goes by (#2407)', async () => {
  const r = room();
  for (const [args, why] of /** @type {const} */ ([
    [{ backend: 'codex' }, /has no `backend`\. Name the harness in `harness`/],
    [{ here: 'true' }, /`here` must be true or false/],
    [{ model: { id: 'opus' } }, /`model` must be text/],
  ])) {
    const said = await asked(r, args);
    assert.equal(said.ok, false);
    assert.match(said.message, why);
    await until(() => !r.rt.turns.has(sessionOf(r, 'planner').id), 'its turn to end');
  }
  assert.equal(r.child(), undefined);
  assert.equal((await asked(r, { description: 'Add a line', harness: null })).ok, true, 'Claude Code adds a description');
});

test('the answer names the harness and the model it runs on, every time (#2404)', async () => {
  const own = await asked(room(), {});
  assert.match(own.message, /^Started [a-z-]+ on it, on Claude Code with Opus 5\.5\. /);
  const other = await asked(room(), { harness: 'codex', model: 'gpt-6-astra' });
  assert.match(other.message, /, on Codex with gpt-6-astra\. /);
});

test('its parent’s own model is taken, and so is any while its harness can’t list them', async () => {
  const r = room();
  r.rt.updatePersona(r.planner.id, { model: 'my-gateway-model' });
  assert.equal((await asked(r, { model: 'my-gateway-model' })).ok, true);
  assert.equal((await asked(room({ 'claude-code': { models: [] } }), { model: 'qwen3' })).ok, true);
  assert.equal((await asked(room({ 'claude-code': new Error('no such host') }), { model: 'qwen3' })).ok, true);
});

test('one that fails tells its parent why, in its harness’s words', async () => {
  const r = room();
  r.play.child.push(async () => {
    throw new Error('There’s an issue with the selected model. It may not exist.');
  });
  start(r, 'Go');
  await r.gone();
  await until(() => r.results().length === 1, 'the result');
  assert.match(r.results()[0], /failed before it finished the task you gave it \(There’s an issue with the selected model\. It may not exist\.\)/);
});
