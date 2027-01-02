// The picker (#2697, server/child-pick.mjs): when an agent starts a temporary one and leaves out its model, one lean call
// on a low-cost model picks the helper’s harness, size and effort. The call is mocked: each test scripts what the model
// answers, and reads what it was asked.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGY_CAPABILITIES } from '../../server/adapters/agy-capabilities.mjs';
import { CODEX_CAPABILITIES } from '../../server/adapters/codex-remote.mjs';
import { setup, start, until } from './child-room.mjs';

/**
 * A room on Codex with Antigravity here too, whose harnesses can answer one call alone, and whose model call answers as
 * `answer` says. asked: each call, as the picker made it. @param {(prompt: string) => { text?: string, why?: string }} answer
 */
function room(answer) {
  const r = setup({ harnesses: { codex: { ...CODEX_CAPABILITIES, models: ['auto'] }, 'antigravity-cli': AGY_CAPABILITIES } });
  for (const name of ['codex', 'antigravity-cli']) r.rt.adapters.get(name).tryModel = async () => {};
  /** @type {{ backend: string, model: string | null, prompt: string, effort?: string }[]} */
  const asked = [];
  const lists = { codex: ['gpt-6-terra', 'gpt-6-luna'], 'antigravity-cli': ['gemini-4-pro', 'gemini-4-hydrogen-low'] };
  r.rt.adapters.models = /** @type {any} */ ({
    list: async (/** @type {string} */ backend) => ({ models: /** @type {any} */ (lists)[backend] ?? [] }),
    last: (/** @type {string} */ backend) => /** @type {any} */ (lists)[backend] ?? [],
    tries: {
      ask: async (/** @type {string} */ backend, /** @type {any} */ _host, /** @type {string | null} */ model, /** @type {any} */ a) => {
        asked.push({ backend, model, prompt: a.prompt, effort: a.effort });
        return answer(a.prompt);
      },
    },
  });
  return { ...r, asked };
}

const answers = (/** @type {object} */ pick) => () => ({ text: `Here it is: ${JSON.stringify(pick)}` });

test('#2697 with no model named, the picker’s harness, size and effort start the helper, and the answer says why', async () => {
  const r = room(answers({ harness: 'antigravity-cli', size: 'small', effort: 'low', why: 'it only lists the files' }));
  const said = start(r, 'List every file under docs/ that names the old API');
  await until(() => r.child(), 'the child');
  assert.equal(r.asked.length, 1, 'one call');
  assert.equal(r.asked[0].backend, 'codex', 'on the parent’s own harness');
  assert.equal(r.asked[0].model, 'gpt-6-luna', 'its low-cost model, as it lists it now');
  assert.equal(r.asked[0].effort, 'low');
  assert.match(r.asked[0].prompt, /List every file under docs\/ that names the old API/, 'it reads the task');
  assert.match(r.asked[0].prompt, /one of codex, antigravity-cli/);
  const child = r.child();
  assert.equal(child.backend, 'antigravity-cli');
  assert.equal(child.model, 'gemini-4-hydrogen-low', 'Antigravity’s own small model');
  assert.equal(child.effort, 'low');
  await until(() => said.ok, 'the answer');
  assert.match(said.message, /\(Postbox picked Antigravity CLI, its small model, low effort\. The picker said: "it only lists the files"\.\)/);
});

test('#2697 a strong pick on the parent’s harness runs the parent’s model at the picked effort', async () => {
  const r = room(answers({ harness: 'codex', size: 'strong', effort: 'high', why: 'it moves comments into designs/' }));
  start(r, 'Move the parser’s comments into designs/parser.md');
  await until(() => r.child(), 'the child');
  const child = r.child();
  assert.equal(child.backend, 'codex');
  assert.equal(child.model, 'gpt-6-terra', 'what the parent’s tier means now');
  assert.notEqual(r.planner.effort, 'high', 'not the parent’s own effort');
  assert.equal(child.effort, 'high');
});

test('#2697 the parent’s word wins: a named model or a copy asks nothing; a named harness is the only one offered', async () => {
  const r = room(answers({ harness: 'codex', size: 'small', effort: 'low', why: 'x' }));
  start(r, 'Run the tests', { model: 'small' });
  await until(() => r.child(), 'the child');
  assert.equal(r.asked.length, 0, 'a named model: no call');

  const copy = room(answers({ harness: 'codex', size: 'small', effort: 'low', why: 'x' }));
  start(copy, 'Review the change', { agent: 'critic' });
  await until(() => copy.child(), 'the copy');
  assert.equal(copy.asked.length, 0, 'a copy runs as the agent it copies: no call');

  const named = room(answers({ harness: 'codex', size: 'small', effort: 'low', why: 'x' }));
  start(named, 'Check the links', { harness: 'antigravity-cli' });
  await until(() => named.child(), 'the child');
  assert.equal(named.asked.length, 1);
  assert.match(named.asked[0].prompt, /one of antigravity-cli\./, 'only the harness it named');
  assert.equal(named.child().backend, 'antigravity-cli');
});

test('#2697 a failed pick starts the helper as with no pick, on its parent’s harness and model, and says so', async () => {
  for (const answer of [() => ({ why: 'The operation was aborted due to timeout' }), () => ({ text: 'Codex, I think.' })]) {
    const r = room(answer);
    const said = start(r, 'Fix the flaky test');
    await until(() => r.child(), 'the child');
    const child = r.child();
    assert.equal(child.backend, 'codex', 'the parent’s harness');
    assert.equal(child.model, 'gpt-6-terra', 'and what its tier means now');
    await until(() => said.ok, 'the answer');
    assert.match(said.message, /\(Postbox couldn’t pick for it: [^)]+\. So it runs as you do\.\)/);
  }
});

test('#2697 a pick of a harness the helper can’t run on isn’t taken', async () => {
  const r = room(answers({ harness: 'kiro-cli', size: 'small', effort: 'low', why: 'x' }));
  const said = start(r, 'Count the TODOs');
  await until(() => r.child(), 'the child');
  assert.equal(r.child().backend, 'codex');
  await until(() => said.ok, 'the answer');
  assert.match(said.message, /couldn’t pick for it: it named no harness the helper can run on \(codex, antigravity-cli\)/);
});

test('#2697 a batch’s answer names each agent’s pick when they differ', async () => {
  const r = room((prompt) =>
    /List every/.test(prompt)
      ? { text: JSON.stringify({ harness: 'codex', size: 'small', effort: 'low', why: 'it only lists' }) }
      : { text: JSON.stringify({ harness: 'antigravity-cli', size: 'strong', effort: 'high', why: 'it designs' }) },
  );
  /** @type {any} */
  const said = {};
  r.play.planner.unshift(async (/** @type {any} */ c) => {
    Object.assign(said, await c.tools.start_agent({ tasks: ['List every file under docs/', 'Design the importer'] }));
    c.text('On it.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => said.ok, 'the answer');
  assert.match(
    said.message,
    /one for each task in order: [\w-]+, on Codex with [^;]+Postbox picked Codex, its small model, low effort[^;]+; [\w-]+, on Antigravity CLI with [^;]+Postbox picked Antigravity CLI, a strong model, high effort/,
  );
});
