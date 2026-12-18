// #1924: a turn lost to the network before reaching its agent (Claude Code’s recorded `connection_failed` with
// `is_api_error_message`, and Codex’s recorded `responseStreamDisconnected` before any output) reads as neverReached
// (server/store-outage.mjs), gives back what it took (takenBack), and hands those notices to the resent turn. A turn
// that already emitted reply text before losing the network reached its agent and does not give them back.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { CODEX_ROOT } from './codex-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const CLAUDE_CONNECTION_FAILED = readFileSync(new URL('fixtures/claude-code/connection-failed.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));

const CODEX_NETWORK_DISCONNECT = readFileSync(new URL('fixtures/codex-app-server/network-disconnect.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));

const NOTICE = '[Postbox] Your message to @critic was delivered.';
const TOOLS_DOWN = /^\[Postbox\] In your last turn, Postbox’s tool server didn’t start/;

/** Plays one Claude Code JSONL stream and closes with `code`. @param {any[]} lines @param {number} code */
function claudeChild(lines, code) {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 1 });
  setImmediate(() => {
    for (const l of lines) child.stdout.write(`${JSON.stringify(l)}\n`);
    child.stdout.end();
    setTimeout(() => child.emit('close', code), 5);
  });
  return child;
}

/** Replays a recorded Codex app-server transcript, answering JSON-RPC requests in order. @param {any[]} lines */
function codexChild(lines) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    pid: 99999,
    kill() {
      child.emit('close', 0, null);
    },
  });
  const send = (/** @type {any} */ obj) => child.stdout.write(`${JSON.stringify(obj)}\n`);
  const notices = lines.filter((l) => l.method);
  const byId = new Map(lines.filter((l) => l.id != null).map((l) => [l.id, l.result]));
  let buf = '';
  child.stdin.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const parts = buf.split('\n');
    buf = parts.pop() ?? '';
    for (const line of parts) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.method === 'initialize') send({ id: msg.id, result: byId.get(1) });
      else if (msg.method === 'mcpServerStatus/list') send({ id: msg.id, result: { data: [] } });
      else if (msg.method === 'skills/extraRoots/set') send({ id: msg.id, result: {} });
      else if (msg.method === 'thread/start') send({ id: msg.id, result: byId.get(2) });
      else if (msg.method === 'turn/start') {
        send({ id: msg.id, result: byId.get(3) });
        setImmediate(() => {
          for (const n of notices) send(n);
        });
      }
    }
  });
  return child;
}

/** Builds a Runtime with one agent whose adapter is wrapped to record each turn’s `message.context`. */
function roomWith(adapter) {
  const store = new Store(null);
  /** @type {any[]} */
  const sent = [];
  const wrapped = {
    name: adapter.name,
    capabilities: adapter.capabilities,
    folderFor: adapter.folderFor?.bind(adapter),
    deliver(/** @type {any} */ session, /** @type {any} */ message, /** @type {any} */ ctx) {
      sent.push(message);
      return adapter.deliver(session, message, ctx);
    },
  };
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(wrapped),
    corpus: { search: () => [], read: () => null, stats: () => ({ books: [], passages: 0 }) },
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: tempDir('pb-net-proj-') });
  const p = rt.createPersona({ handle: 'builder', backend: adapter.name });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  const se = arrange.agentIn(rt, t.id);
  const settle = async () => {
    for (let i = 0; i < 400 && (arrange.liveTurns(rt) || arrange.exitingTurns(rt)); i++) await new Promise((r) => setTimeout(r, 5));
  };
  return { rt, store, se, t, sent, settle };
}

const CLAUDE_OK = [
  { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'OK' }] } },
  { type: 'result', subtype: 'success', is_error: false, result: 'OK' },
];

const CODEX_OK = [
  ...CODEX_NETWORK_DISCONNECT.slice(0, 4),
  { method: 'item/agentMessage/delta', params: { itemId: 'msg_1', delta: 'OK' } },
  { method: 'item/completed', params: { item: { id: 'msg_1', type: 'agentMessage', text: 'OK' } } },
  {
    method: 'turn/completed',
    params: { threadId: '00000000-0000-4000-8000-000000001924', turn: { id: '00000000-0000-4000-8000-000000001925', status: 'completed', error: null } },
  },
];

test('#1924 Claude Code: recorded connection_failed with is_api_error_message is neverReached and gives back notices to the resent turn', async () => {
  let run = 0;
  const adapter = new ClaudeCodeAdapter({
    bin: 'claude',
    workRoot: tempDir('pb-net-claude-'),
    spawnImpl: () => (++run === 1 ? claudeChild(CLAUDE_CONNECTION_FAILED, 1) : claudeChild(CLAUDE_OK, 0)),
  });
  const r = roomWith(adapter);
  arrange.setSession(r.rt, r.se.id, { context: [NOTICE], backendState: { postboxToolsDown: 'ran' } });

  r.rt.sendMessage(r.t.id, { text: 'Please check.' });
  await r.settle();

  assert.equal(r.sent.length, 2, 'failed network turn is automatically resent once');
  assert.ok((r.sent[0].context ?? []).includes(NOTICE), 'first turn took the waiting notice');
  assert.ok((r.sent[1].context ?? []).includes(NOTICE), 'resent turn received the waiting notice back');
  assert.ok(
    (r.sent[1].context ?? []).some((/** @type {string} */ x) => TOOLS_DOWN.test(x)),
    'resent turn received the tools-down note back',
  );
});

test('#1924 Codex: recorded mid-stream disconnect before output is neverReached and gives back notices to the resent turn', async () => {
  let run = 0;
  const adapter = new CodexAdapter({
    workRoot: CODEX_ROOT,
    spawnImpl: () => codexChild(++run === 1 ? CODEX_NETWORK_DISCONNECT : CODEX_OK),
  });
  const r = roomWith(adapter);
  arrange.setSession(r.rt, r.se.id, { context: [NOTICE], backendState: { postboxToolsDown: 'ran' } });

  r.rt.sendMessage(r.t.id, { text: 'Please check.' });
  await r.settle();

  assert.equal(r.sent.length, 2, 'failed network turn is automatically resent once');
  assert.ok((r.sent[0].context ?? []).includes(NOTICE), 'first turn took the waiting notice');
  assert.ok((r.sent[1].context ?? []).includes(NOTICE), 'resent turn received the waiting notice back');
  assert.ok(
    (r.sent[1].context ?? []).some((/** @type {string} */ x) => TOOLS_DOWN.test(x)),
    'resent turn received the tools-down note back',
  );
});

test('#1924 Codex: network disconnect after reply text reached the agent does not give notices back to the resent turn', async () => {
  const AFTER_TEXT_DISCONNECT = [
    ...CODEX_NETWORK_DISCONNECT.slice(0, 4),
    { method: 'item/agentMessage/delta', params: { itemId: 'msg_1', delta: 'Working on it.' } },
    ...CODEX_NETWORK_DISCONNECT.slice(4),
  ];
  let run = 0;
  const adapter = new CodexAdapter({
    workRoot: CODEX_ROOT,
    spawnImpl: () => codexChild(++run === 1 ? AFTER_TEXT_DISCONNECT : CODEX_OK),
  });
  const r = roomWith(adapter);
  arrange.setSession(r.rt, r.se.id, { context: [NOTICE], backendState: { postboxToolsDown: 'ran' } });

  r.rt.sendMessage(r.t.id, { text: 'Please check.' });
  await r.settle();

  assert.equal(r.sent.length, 2, 'failed network turn is automatically resent once');
  assert.ok((r.sent[0].context ?? []).includes(NOTICE), 'first turn took the waiting notice');
  assert.ok(!(r.sent[1].context ?? []).includes(NOTICE), 'resent turn is not told the waiting notice twice');
  assert.ok(!(r.sent[1].context ?? []).some((/** @type {string} */ x) => TOOLS_DOWN.test(x)), 'resent turn is not told tools-down twice');
});
