// A temporary agent on its parent’s harness runs as its parent does (#2493): a Codex parent on Codex’s default ran
// the model Codex reported for its thread, an inference profile, and a child that named no model was given Codex’s
// default again in a new thread, a model ID its provider runs only through a profile, and failed before any output.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexModelOf } from '../../server/adapters/codex.mjs';
import { CODEX_CAPABILITIES } from '../../server/adapters/codex-remote.mjs';
import { sessionOf, setup, turnsOf, until } from './child-room.mjs';

/** What the parent’s Codex thread ran: an inference profile, as its turn reported it. */
const PROFILE = 'us.openai.gpt-6-sol';
/** Bedrock’s refusal of the model ID Codex’s default names in a new thread, as the issue quotes it. */
const ON_DEMAND =
  'Invocation of model ID openai.gpt-6-sol with on-demand throughput isn’t supported. Retry your request with the ID or ARN of an inference profile that contains this model.';

/**
 * A room on Codex whose child turns run as Codex would: the model they name, else Codex’s default for a new thread,
 * which this provider refuses. @param {string} [model]  @planner’s setting
 */
function room(model = 'auto') {
  const r = setup({ harnesses: { codex: { ...CODEX_CAPABILITIES, models: ['gpt-6-sol', 'auto'] } } });
  r.rt.updatePersona(r.planner.id, { model });
  r.play.child.push(async (/** @type {any} */ c) => {
    const named = codexModelOf(c.persona); // what thread/start and turn/start name (server/adapters/codex.mjs)
    if (!named) throw new Error(ON_DEMAND);
    c.text(`OK on ${named}`);
  });
  return r;
}

/** The model the child’s first turn ran with, by its record then. @param {any} r */
const childModel = async (r) => (await until(() => turnsOf(r, 'child')[0], 'the child’s turn')).c.persona.model;

/**
 * @planner’s turn reports the model it runs, as Codex’s turn/start does, then starts a child.
 * @param {any} r @param {any} [args] @param {string} [ran]  the model it reports
 */
function start(r, args = {}, ran = PROFILE) {
  /** @type {any} */
  const said = {};
  r.play.planner.unshift(async (/** @type {any} */ c) => {
    c.reported({ model: ran, effort: 'medium' });
    Object.assign(said, await c.tools.start_agent({ task: 'Return the word OK.', here: true, ...args }));
    c.text('On it.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  return said;
}

test('a child of a Codex parent on Codex’s default runs the model its parent’s turn ran, and answers', async () => {
  const r = room();
  const said = start(r);
  await r.gone();
  await until(() => r.results().length === 1, 'the result');
  assert.doesNotMatch(r.results()[0], /on-demand throughput/);
  assert.match(r.results()[0], /finished the task you gave it/);
  assert.match(r.results()[0], /OK on us\.openai\.gpt-6-sol/);
  assert.equal(await childModel(r), PROFILE);
  assert.match(said.message, /, on Codex with us\.openai\.gpt-6-sol\. /);
});

test('a parent that names its model gives it as it is; a named `model` or a copy of another agent isn’t the parent’s run', async () => {
  const named = room('gpt-6-sol');
  const own = start(named);
  await until(() => own.message, 'the answer');
  assert.equal(await childModel(named), 'gpt-6-sol');

  const asked = room();
  const other = start(asked, { model: 'gpt-6-sol' });
  await until(() => other.message, 'the answer');
  assert.equal(await childModel(asked), 'gpt-6-sol');

  const copy = room();
  const critic = /** @type {any} */ (Object.values(copy.store.state.personas).find((/** @type {any} */ p) => p.handle === 'critic'));
  copy.rt.updatePersona(critic.id, { model: 'auto' });
  const copied = start(copy, { agent: 'critic' });
  await until(() => copied.message, 'the answer');
  assert.equal(await childModel(copy), 'auto', 'critic’s own setting, not what planner’s turn ran');
});

test('a child that copies its own parent, by naming the parent as its agent, still runs the model its parent’s turn ran', async () => {
  const r = room();
  const said = start(r, { agent: 'planner' });
  await until(() => said.message, 'the answer');
  assert.equal(await childModel(r), PROFILE, 'a copy of the parent is the parent: what its turn ran, not its setting');
});

test('a report that was cut isn’t a model to run, even when the cut kept a character whole and fell one short', async () => {
  const r = room();
  const said = start(r, {}, `${'a'.repeat(99)}😀tail`); // the cut to 100 would split the emoji, so it keeps 99
  await until(() => said.message, 'the answer');
  assert.equal(sessionOf(r, 'planner').lastModel, 'a'.repeat(99), 'the session kept the cut report');
  assert.equal(await childModel(r), 'auto', 'planner’s own setting, not its cut report');
});
