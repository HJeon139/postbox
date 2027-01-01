// #2914: agy runs the rest of the model’s calls after a refused one, then ends the turn with nothing said. The turn
// still goes on once for the agent to say what was refused (server/adapters/antigravity-cli.mjs), for a temporary
// agent as for any other: the refusal needn’t be the turn’s last step.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AntigravityCliAdapter, refusalFollowUp } from '../server/adapters/antigravity-cli.mjs';
import { fakeCtx } from './kiro-cli-fakes.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A recorded stream: a refused read of the worktree’s .git, a read of a missing file, then an empty SUCCESS. */
const fixture = (/** @type {string} */ name) =>
  readFileSync(new URL(`fixtures/antigravity-cli/${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n');
const id = 'c5c0e22c-b6ee-495d-bd08-85dfa54ed094';
/** The recorded reply of another turn, in this one’s conversation. */
const reply = fixture('first').map((l) => l.replace(/"conversation_id":"[^"]*"/g, `"conversation_id":"${id}"`));

test('a temporary agent’s turn goes on once after a refusal that the rest of its reply’s calls followed', async () => {
  const root = tempDir('pb-agy-');
  const folder = join(root, 'children', 'olive-wren');
  mkdirSync(folder, { recursive: true });
  const runs = [fixture('refused-git-then-missing'), reply];
  /** @type {string[][]} */
  const started = [];
  const spawnImpl = (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
    const lines = runs[started.length];
    started.push(args);
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
    setImmediate(() => {
      child.stdout.end(`${lines.join('\n')}\n`);
      child.stderr.end();
      setImmediate(() => child.emit('close', 0));
    });
    return child;
  };
  const adapter = new AntigravityCliAdapter({
    workRoot: join(root, 'work'),
    settingsFile: join(root, 'settings.json'),
    spawnImpl: /** @type {any} */ (spawnImpl),
    env: {},
  });
  const ctx = fakeCtx();
  ctx.persona = {
    ...ctx.persona,
    model: 'gemini-3.8-flash-high',
    permissionMode: 'auto',
    folder,
    child: { by: 'se_parent', topicId: 'th_c', replyTo: 'th_c' },
  };
  await adapter.deliver({}, { kind: 'user', text: 'Review it.' }, ctx);
  assert.equal(started.length, 2);
  assert.equal(started[1][started[1].indexOf('--conversation') + 1], id);
  assert.equal(started[1].at(-1), `--print=${refusalFollowUp('Read .git')}`);
  assert.equal(ctx.calls.text, 'hello there\n');
});
