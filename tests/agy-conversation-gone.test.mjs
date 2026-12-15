// A conversation agy no longer has (#2318): since 1.5.20 it ends the run before any init (recorded on 1.5.31), where an
// older agy started a new one in its place (tests/antigravity-cli.test.mjs). The turn starts over either way.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AntigravityCliAdapter, createAgyMapper } from '../server/adapters/antigravity-cli.mjs';
import { fakeCtx } from './kiro-cli-fakes.mjs';
import { tempDir } from './temp-dirs.mjs';

const id = '00000000-0000-4000-8000-000000000001';
/** The one line agy printed, exit 1, for --conversation with an id it doesn’t have. */
const line = { event: 'result', result: { conversation_id: id, status: 'ERROR', response: '', error: `conversation "${id}" not found`, num_turns: 0 } };
const ctx = () => ({ persona: { model: 'gemini-4-hydrogen-low' }, text() {}, status() {}, activity() {}, reported() {}, saveState() {}, state: {} });

test('#2318 agy ending the run because the conversation is gone reads as a missing session, not a failed turn', () => {
  const m = createAgyMapper(ctx(), { resumed: id });
  m.push(line);
  assert.equal(m.missingSession, true);
  assert.equal(m.error, null);
});

test('#2318 the same words on a turn that resumed nothing stay its error', () => {
  const m = createAgyMapper(ctx());
  m.push(line);
  assert.equal(m.missingSession, false);
  assert.match(m.error ?? '', /conversation/);
});

test('#2318 the same words at the end of a run that opened its conversation stay that run’s', () => {
  const m = createAgyMapper(ctx(), { resumed: id });
  m.push({ event: 'init', conversation_id: id, init: { model: 'gemini-4-hydrogen-low' } });
  m.push(line);
  assert.equal(m.missingSession, false);
  assert.equal(m.sessionId, id, 'its conversation is kept');
});

test('#2318 a turn whose conversation is gone starts over once, says so, and keeps the new one', async () => {
  const root = tempDir('pb-agy-gone-');
  const fresh = '00000000-0000-4000-8000-000000000002';
  const runs = [
    { code: 1, lines: [line] },
    {
      code: 0,
      lines: [
        { event: 'init', conversation_id: fresh, init: { model: 'gemini-4-hydrogen-low' } },
        { event: 'step_update', step_update: { conversation_id: fresh, step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'Hello.' } },
        { event: 'result', result: { conversation_id: fresh, status: 'SUCCESS', response: 'Hello.' } },
      ],
    },
  ];
  /** @type {string[][]} */
  const started = [];
  const spawnImpl = (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
    const run = runs[started.length];
    started.push(args);
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
    setImmediate(() => {
      child.stdout.end(`${run.lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
      child.stderr.end();
      setImmediate(() => child.emit('close', run.code));
    });
    return child;
  };
  const adapter = new AntigravityCliAdapter({
    workRoot: join(root, 'work'),
    settingsFile: join(root, 'settings.json'),
    spawnImpl: /** @type {any} */ (spawnImpl),
    env: {},
  });
  const turn = fakeCtx({ state: { agySessionId: id } });
  await adapter.deliver({}, { kind: 'user', text: 'hi' }, turn);
  assert.equal(started.length, 2);
  assert.equal(started[0][started[0].indexOf('--conversation') + 1], id);
  assert.ok(!started[1].includes('--conversation'));
  assert.match(started[1].at(-1) ?? '', /^--print=\[Postbox\] .*fresh start/);
  assert.equal(turn.calls.text, 'Hello.');
  assert.equal(turn.calls.saved.agySessionId, fresh);
});
