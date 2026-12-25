// #2634’s review: a harness’s headroom reached Claude Code’s turns (tests/child-headroom-wiring.test.mjs), but an
// adapter that dropped ctx.headroom after its `...ctx` spread left every test green. Each test here drives one adapter’s
// own turn through the fake its tests already use, and reads the headroom in what that adapter sends.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { KiroCliAdapter } from '../server/adapters/kiro-cli.mjs';
import { MESSAGE_FILE } from '../shared/remote-protocol.mjs';
import { fakeAppServer } from './codex-fixture.mjs';
import { fakeCtx, fakeSpawn, fixture } from './kiro-cli-fakes.mjs';
import { setup as remoteSetup, startOf } from './kiro-cli-remote-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const HEADROOM = '- Claude Code: 5 h 40% used, resets in 3 h\n- Codex: no usage reading';
/** The hand-off’s line, then the headroom on the lines after it (server/adapters/guide-hand-off.mjs). */
const CARRIES = /Choose by headroom: [^\n]*\n- Claude Code: 5 h 40% used, resets in 3 h\n- Codex: no usage reading/;

/** A recorded Antigravity stream, as its lines. @param {string} name */
const agyLines = (name) =>
  readFileSync(new URL(`fixtures/antigravity-cli/${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n');

test('#2634 a Codex turn carries the headroom into turn/start', async () => {
  /** @type {any[]} */
  const seen = [];
  const state = {};
  const ctx = {
    persona: { handle: 'coder', backend: 'codex', permissionMode: 'auto' },
    project: { folder: tempDir('pb-headroom-codex-') },
    handles: ['coder'],
    state,
    signal: new AbortController().signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=headroom',
    text() {},
    activity() {},
    status() {},
    checkpoint() {},
    pathOf: () => null,
    saveState: (/** @type {any} */ patch) => Object.assign(state, patch),
    headroom: HEADROOM,
  };
  const adapter = new CodexAdapter({ spawnImpl: /** @type {any} */ (() => fakeAppServer(seen)) });
  await adapter.deliver({}, { kind: 'user', text: 'Go.' }, ctx);
  const turn = seen.find((request) => request.method === 'turn/start');
  assert.match(turn.params.input[0].text, CARRIES);
});

test('#2634 a Kiro CLI turn carries the headroom into its prompt', async () => {
  const root = tempDir('pb-headroom-kiro-');
  /** @type {any[]} */
  const seen = [];
  const adapter = new KiroCliAdapter({
    workRoot: join(root, 'work'),
    isolatedHome: join(root, 'home'),
    spawnImpl: /** @type {any} */ (fakeSpawn([{ lines: fixture('first'), code: 0 }], seen)),
    env: {},
  });
  const ctx = fakeCtx({ headroom: HEADROOM });
  ctx.persona = { ...ctx.persona, backend: 'kiro-cli' };
  await adapter.deliver({}, { kind: 'user', text: 'Go.' }, ctx);
  assert.match(seen[0].args.at(-1), CARRIES);
});

test('#2634 an Antigravity turn on this computer carries the headroom into its prompt', async () => {
  const root = tempDir('pb-headroom-agy-');
  /** @type {string[][]} */
  const spawned = [];
  const adapter = new AntigravityCliAdapter({
    workRoot: join(root, 'work'),
    settingsFile: join(root, 'settings.json'),
    spawnImpl: /** @type {any} */ (
      (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
        spawned.push(args);
        const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => {} });
        setImmediate(() => {
          for (const l of agyLines('block')) child.stdout.write(`${l}\n`);
          child.stdout.end();
          child.stderr.end();
          setImmediate(() => child.emit('close', 0));
        });
        return child;
      }
    ),
    env: {},
  });
  const ctx = fakeCtx({ headroom: HEADROOM });
  ctx.persona = {
    handle: 'gem',
    backend: 'antigravity-cli',
    model: 'gemini-3.8-flash-high',
    permissionMode: 'ask',
    tools: [],
    description: '',
    instructions: '',
  };
  ctx.handles = ['gem'];
  await adapter.deliver({}, { kind: 'user', text: 'Go.' }, ctx);
  const print = spawned[0].find((a) => a.startsWith('--print='));
  assert.match(String(print), CARRIES);
});

test('#2634 an Antigravity turn on a host carries the headroom into the message it sends there', async () => {
  const s = await remoteSetup({ persona: { id: 'pe_gem', handle: 'gem', backend: 'antigravity-cli', model: 'gemini-3.8-flash-high', permissionMode: 'auto' } });
  s.ctx.remote.welcome = { ...s.ctx.remote.welcome, harnesses: [{ name: 'antigravity-cli', path: '/x/agy', version: '1.5.31', looked: [] }] };
  Object.assign(s.ctx, { headroom: HEADROOM });
  const adapter = new AntigravityCliAdapter({
    workRoot: join(s.root, 'work'),
    spawnImpl: /** @type {any} */ (() => assert.fail('A remote turn never spawns here.')),
    settingsFile: join(s.root, 'settings.json'),
  });
  const turn = adapter.deliver({ id: 'se_1' }, { kind: 'user', text: 'Go.' }, s.ctx);
  const start = await startOf(s.d);
  for (const l of agyLines('first')) s.d.append(start.turn, l);
  s.d.end(start.turn, { code: 0, signal: null });
  await turn;
  const sent = JSON.parse(start.files.find((/** @type {any} */ f) => f.name === MESSAGE_FILE).text);
  assert.match(sent.message.content, CARRIES);
});
