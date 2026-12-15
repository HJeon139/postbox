// An Antigravity turn out of quota, as agy 1.5.31 says it (recorded 15 December 2026, its ids replaced): the result’s
// status is only ERROR, and the quota’s is in the line agy writes for programs on stderr.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { quotaIn } from '../server/adapters/agy-errors.mjs';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { failureClass } from '../server/harness-failure.mjs';
import { tempDir } from './temp-dirs.mjs';

const WORDS = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h31m44s.';
const STDOUT = [
  { event: 'init', conversation_id: 'c-1', init: { model: 'gemini-4-carbon-medium', cwd: '/w', tools: [] } },
  { event: 'step_update', step_update: { conversation_id: 'c-1', step_index: 0, state: 'DONE', step_type: 'user_input' } },
  { event: 'step_update', step_update: { conversation_id: 'c-1', step_index: 1, state: 'DONE', step_type: 'error_message' } },
  {
    event: 'result',
    result: { conversation_id: 'c-1', status: 'ERROR', response: '', error: WORDS, num_turns: 1, finished_reason: 'error' },
  },
];
const line = (/** @type {object} */ more = {}) =>
  `AGY_ERROR: ${JSON.stringify({ short_error: `RESOURCE_EXHAUSTED (code 429): ${WORDS}`, status: 'RESOURCE_EXHAUSTED', error_code: 429, retryable: true, ...more })}`;
const RESET_MS = ((2 * 60 + 31) * 60 + 44) * 1000;

/** A turn of an adapter whose agy prints these. @param {string} stderr */
function turn(stderr) {
  const root = tempDir('pb-agy-quota-');
  const spawnImpl = () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 1, kill() {} });
    setImmediate(() => {
      for (const e of STDOUT) child.stdout.write(`${JSON.stringify(e)}\n`);
      child.stderr.write(stderr);
      child.stdout.end();
      setTimeout(() => child.emit('close', 3), 10);
    });
    return child;
  };
  const adapter = new AntigravityCliAdapter({
    workRoot: join(root, 'work'),
    spawnImpl: /** @type {any} */ (spawnImpl),
    env: {},
    settingsFile: join(root, 'settings.json'),
    hookProbe: /** @type {any} */ (async () => true),
    usage: null,
  });
  const ctx = {
    signal: new AbortController().signal,
    mcpUrl: 'http://127.0.0.1:4280/mcp?session=se_1',
    persona: { handle: 'agent', permissionMode: 'auto', folder: join(root, 'work'), description: '', instructions: '' },
    project: null,
    handles: ['agent'],
    state: {},
    pathOf: () => null,
    ...Object.fromEntries(['saveState', 'text', 'activity', 'status', 'compaction', 'denied'].map((name) => [name, () => {}])),
  };
  return adapter.deliver({}, { kind: 'user', text: 'Reply OK' }, ctx).then(
    () => null,
    (/** @type {any} */ e) => e,
  );
}

test('a turn agy ends out of quota is a quota’s failure, with its reset, so it waits for that and not for the person', async () => {
  const before = Date.now();
  const error = await turn(`error: ${WORDS}\n${line()}\n`);
  assert.match(error?.message ?? '', /Individual quota reached/);
  const failure = /** @type {any} */ (failureClass(error));
  assert.equal(failure?.kind, 'quota');
  assert.ok(failure.until >= before + RESET_MS && failure.until <= Date.now() + RESET_MS);
});

test('any other error agy reports stays a failure, and a line cut short or not agy’s says nothing', async () => {
  const error = await turn(`${line({ status: 'INTERNAL', short_error: 'INTERNAL (code 500): Try again. Resets in 2h.' })}\n`);
  assert.notEqual(/** @type {any} */ (failureClass(error))?.kind, 'quota');
  for (const said of ['', line().slice(12), `${line().slice(0, 60)}\n`, `it printed ${line()}`]) assert.equal(quotaIn(said, 0), null, said);
  assert.deepEqual(quotaIn(line({ short_error: 'RESOURCE_EXHAUSTED' }), 0), { until: null }, 'a quota with no reset time');
});
