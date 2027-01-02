// #118, as the owner decided: no “Retry with…” button. After the person changes an agent’s model in its settings, the
// existing Retry runs the same request on the new model: a turn reads its persona when it starts (turn-run.mjs,
// deliver), and Retry starts a new turn with what the failed one was asked. Here Claude Code’s own adapter runs a
// stand-in CLI, so the model is the `--model` the retried process starts with. No model runs here.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updatePersonaGuarded } from '../server/narrow-save.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { runtimeOn, until } from './live-process-room.mjs';
import { tempDir } from './temp-dirs.mjs';

const OLD = 'claude-opus-5-5';
const NEW = 'claude-sonnet-5-5';
const ASKED = 'please build the report';

// A turn the model stopped, with the refusal Claude Code reports (tests/model-stop-harness.test.mjs).
const [init] = fixture('block');
const said = 'API Error: Claude can’t help with this request.';
const stopped = [
  init,
  { type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'refusal' } } },
  { type: 'assistant', is_api_error_message: true, message: { id: 'm1', stop_reason: 'refusal', content: [{ type: 'text', text: said }] } },
  { type: 'result', subtype: 'success', is_error: true, result: said, session_id: init.session_id },
];

/** The value after `flag` in a process’s arguments. @param {string[]} args @param {string} flag */
const after = (args, flag) => args[args.indexOf(flag) + 1];

/** @coder and @helper on Claude Code, both on OLD; @coder’s turn for the person’s message is stopped by the model. */
async function stoppedTurn() {
  const store = new Store(null);
  const { rt, spawned } = runtimeOn(store, [stopped, 'block']);
  store.emit('project', { id: 'p1', name: 'P', folder: tempDir('pb-retry-model-') });
  const coder = rt.createPersona({ handle: 'coder', backend: 'claude-code', model: OLD });
  const helper = rt.createPersona({ handle: 'helper', backend: 'claude-code', model: OLD });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [coder.id, helper.id] });
  const se = arrange.sessionsIn(rt, t.id).find((/** @type {any} */ s) => s.personaId === coder.id);
  rt.sendMessage(t.id, { text: `@coder ${ASKED}` });
  const failedReply = () => store.items(t.id).find((/** @type {any} */ i) => i.kind === 'agent' && i.sessionId === se.id && i.status === 'failed');
  await until(() => Boolean(failedReply()) && !rt.turns.has(se.id) && !rt.running.executionOf(se.id), 'the model stopped coder’s turn');
  assert.match(failedReply().error ?? failedReply().text ?? '', /model stopped this turn/i, 'the failure is the model’s');
  assert.equal(after(spawned[0].args, '--model'), OLD, 'the first turn ran on the old model');
  return { rt, store, t, se, coder, helper, spawned, failed: failedReply() };
}

/** Presses Retry on the failed reply and waits for the retried turn to run. @param {any} r */
async function retried(r) {
  await r.rt.retry(r.t.id, r.failed.id);
  await until(() => r.spawned.length === 2 && !r.rt.turns.has(r.se.id), 'the retried turn ran');
  assert.equal(r.store.item(r.t.id, r.failed.id)?.status, 'retried');
  const [, run] = r.spawned;
  assert.match(run.stdin, new RegExp(ASKED), 'the retried turn carries the same request');
  return run;
}

test('#118 Retry after the person changes the agent’s model runs the same request on the new model', { timeout: 15_000 }, async () => {
  const r = await stoppedTurn();
  // The save the settings page sends (PATCH /api/personas/:id).
  updatePersonaGuarded(r.rt, r.coder.id, { model: NEW });
  const run = await retried(r);
  assert.equal(after(run.args, '--model'), NEW);
});

test('#118 Retry with the model unchanged runs on the same model', { timeout: 15_000 }, async () => {
  const r = await stoppedTurn();
  const run = await retried(r);
  assert.equal(after(run.args, '--model'), OLD);
});

test('#118 a model change on another agent leaves this agent’s Retry on its own model', { timeout: 15_000 }, async () => {
  const r = await stoppedTurn();
  updatePersonaGuarded(r.rt, r.helper.id, { model: NEW });
  const run = await retried(r);
  assert.equal(after(run.args, '--model'), OLD);
});
