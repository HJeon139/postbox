// #2121: Kiro and Antigravity exit 0 without a terminal result event.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AntigravityCliAdapter, exitError as agyExitError } from '../server/adapters/antigravity-cli.mjs';
import { KiroCliAdapter, exitError as kiroExitError } from '../server/adapters/kiro-cli.mjs';
import { tempDir } from './temp-dirs.mjs';

const fixture = (dir, name) =>
  readFileSync(new URL(`fixtures/${dir}/${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

function fakeCtx(folder) {
  const calls = { text: '', activity: [], status: [], saved: {} };
  const abort = new AbortController();
  return {
    calls,
    signal: abort.signal,
    mcpUrl: 'http://127.0.0.1:4280/mcp?session=se_1',
    persona: { handle: 'agent', permissionMode: 'ask', usesHostSetup: false, folder, description: '', instructions: '' },
    project: null,
    handles: ['agent'],
    state: {},
    saveState: (p) => Object.assign(calls.saved, p),
    pathOf: () => null,
    text: (d) => {
      calls.text += d;
    },
    activity: (a) => calls.activity.push(a),
    status: (s) => calls.status.push(s),
    compaction: () => {},
    denied: () => {},
  };
}

function fakeSpawn(lines, { code = 0, stderr = '' } = {}) {
  return () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: 1 });
    child.kill = () => {};
    setImmediate(() => {
      for (const l of lines) child.stdout.write(`${JSON.stringify(l)}\n`);
      if (stderr) child.stderr.write(stderr);
      child.stdout.end();
      setTimeout(() => child.emit('close', code), 10);
    });
    return child;
  };
}

test('#2121: Kiro exit 0 without runFinished succeeds after turn_end (end_turn) and rejects otherwise without saying code 0', async () => {
  const root = tempDir('pb-kiro-2121-');
  const lines = fixture('kiro-cli', 'first');
  const afterEndTurn = lines.slice(0, -1); // stops after turn_end (stopReason: end_turn), omitting runFinished
  const beforeEndTurn = lines.slice(0, 14); // stops before turn_end

  // 1. Clean exit 0 after turn_end (end_turn): resolves cleanly and keeps reply.
  const okCtx = fakeCtx(join(root, 'work'));
  await new KiroCliAdapter({
    workRoot: join(root, 'work'),
    isolatedHome: join(root, 'home'),
    spawnImpl: /** @type {any} */ (fakeSpawn(afterEndTurn, { code: 0 })),
    env: { KIRO_HOME: join(root, 'kiro') }, // never the real ~/.kiro
  }).deliver({}, { kind: 'user', text: 'Say ok' }, okCtx);
  assert.equal(okCtx.calls.text, 'OK');

  // 2. Clean exit 0 before turn_end: rejects with “ended without finishing the turn”, never “exited with code 0”.
  await assert.rejects(
    new KiroCliAdapter({
      workRoot: join(root, 'work'),
      isolatedHome: join(root, 'home'),
      spawnImpl: /** @type {any} */ (fakeSpawn(beforeEndTurn, { code: 0 })),
      env: { KIRO_HOME: join(root, 'kiro') }, // never the real ~/.kiro
    }).deliver({}, { kind: 'user', text: 'Say ok' }, fakeCtx(join(root, 'work'))),
    /Kiro ended without finishing the turn/,
  );

  // 3. A new turn_start after turn_end clears endTurn so exit 0 rejects.
  await assert.rejects(
    new KiroCliAdapter({
      workRoot: join(root, 'work'),
      isolatedHome: join(root, 'home'),
      spawnImpl: /** @type {any} */ (fakeSpawn([...afterEndTurn, lines[10]], { code: 0 })),
      env: { KIRO_HOME: join(root, 'kiro') }, // never the real ~/.kiro
    }).deliver({}, { kind: 'user', text: 'Say ok' }, fakeCtx(join(root, 'work'))),
    /Kiro ended without finishing the turn/,
  );

  // 4. Nonzero exit after turn_end still rejects with the exit code.
  await assert.rejects(
    new KiroCliAdapter({
      workRoot: join(root, 'work'),
      isolatedHome: join(root, 'home'),
      spawnImpl: /** @type {any} */ (fakeSpawn(afterEndTurn, { code: 1 })),
      env: { KIRO_HOME: join(root, 'kiro') }, // never the real ~/.kiro
    }).deliver({}, { kind: 'user', text: 'Say ok' }, fakeCtx(join(root, 'work'))),
    /Kiro exited with code 1/,
  );

  assert.equal(kiroExitError(0), 'Kiro ended without finishing the turn.');
});

test('#2121: Kiro clean exit 0 after turn_end calls finish() to close open tool steps', async () => {
  const root = tempDir('pb-kiro-2121-finish-');
  const shell = fixture('kiro-cli', 'auto-shell');
  // Open tool_call (in_progress, omitting its completed update) followed by turn_end (end_turn) and exit 0.
  const openTool = [...shell.slice(0, 19), shell[27]];
  const ctx = fakeCtx(join(root, 'work'));
  await new KiroCliAdapter({
    workRoot: join(root, 'work'),
    isolatedHome: join(root, 'home'),
    spawnImpl: /** @type {any} */ (fakeSpawn(openTool, { code: 0 })),
    env: { KIRO_HOME: join(root, 'kiro') }, // never the real ~/.kiro
  }).deliver({}, { kind: 'user', text: 'Run echo' }, ctx);
  assert.equal(ctx.calls.activity.at(-1).state, 'done');
});

test('#2121: Antigravity exit 0 without result rejects without saying “exited with code 0”', async () => {
  const root = tempDir('pb-agy-2121-');
  const lines = fixture('antigravity-cli', 'first').slice(0, -1); // omits trailing result event
  await assert.rejects(
    new AntigravityCliAdapter({
      workRoot: join(root, 'work'),
      settingsFile: join(root, 'settings.json'),
      spawnImpl: /** @type {any} */ (fakeSpawn(lines, { code: 0 })),
    }).deliver({}, { kind: 'user', text: 'hi' }, fakeCtx(join(root, 'work'))),
    /Antigravity ended without finishing the turn/,
  );
  assert.equal(agyExitError(0), 'Antigravity ended without finishing the turn.');
  assert.equal(agyExitError(0, 'stderr note\n'), 'Antigravity ended without finishing the turn: stderr note.');
});
