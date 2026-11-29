import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { agyContextLookup } from '../server/adapters/agy-context.mjs';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { tempDir } from './temp-dirs.mjs';

// Sanitized metadata from the agy 1.5.19 headless Neon turn reopened through ACP (#2041).
const sessionId = '414cb4a0-b91b-4639-8c63-ca0cfeb567b5';
const model = 'gemini-4-neon-medium';
const loadedModel = 'gemini-4-neon-high';
const usage = { sessionUpdate: 'usage_update', used: 11_067, size: 1_048_576 };

function fixture({
  loaded = loadedModel,
  updated = sessionId,
  loadError = false,
  size = usage.size,
  loadedSession = sessionId,
  version = '1.5.19',
  used = usage.used,
  stopProbeChild = (child) => child.emit('close', null),
} = {}) {
  const requests = [];
  const commands = [];
  const rings = [];
  const state = {};
  const cwd = tempDir('postbox-agy-context-');
  const emitLine = (child, message) => child.stdout.write(JSON.stringify(message) + '\n');
  const spawnImpl = (_bin, args) => {
    commands.push(args);
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    child.kill = () => child.emit('close', null);
    if (args[0] === 'acp') {
      child.kill = () => stopProbeChild(child);
      child.stdin.on('data', (chunk) => {
        const request = JSON.parse(chunk.toString());
        requests.push(request);
        const { id, method } = request;
        if (method === 'initialize') {
          emitLine(child, { jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
        }
        if (method === 'session/load') {
          emitLine(child, { jsonrpc: '2.0', method: 'session/update', params: { sessionId: updated, update: { ...usage, used, size } } });
          emitLine(child, {
            jsonrpc: '2.0',
            id,
            ...(loadError
              ? { error: { code: -32603, message: 'session unavailable' } }
              : { result: { sessionId: loadedSession, models: { currentModelId: loaded } } }),
          });
        }
      });
    } else {
      setImmediate(() => {
        emitLine(child, { event: 'init', conversation_id: sessionId, init: { model } });
        emitLine(child, {
          event: 'step_update',
          step_update: { step_type: 'agent_response', usage: { input_tokens: 11_038, cache_read_tokens: 0 } },
        });
        emitLine(child, { event: 'result', result: { status: 'SUCCESS' } });
        child.emit('close', 0);
      });
    }
    return child;
  };
  const adapter = new AntigravityCliAdapter({ workRoot: cwd, version, spawnImpl });
  const ctx = {
    persona: { model },
    signal: new AbortController().signal,
    state,
    saveState: (patch) => Object.assign(state, patch),
    status: (patch) => {
      if (Object.hasOwn(patch, 'ctx')) rings.push(patch.ctx);
    },
    text() {},
    activity() {},
  };
  const run = () => adapter.run({ ctx, cwd, addDirs: [], prompt: 'Keep it short.', sessionId: state.agySessionId ?? null });
  return { run, rings, commands, requests, state };
}

test('#2041 Neon shows the reported session percentage and later turns reuse its window', async () => {
  const { run, rings, commands, requests } = fixture();
  await run();
  assert.equal(rings.at(-1), 1, 'the completed Neon session’s context ring fills');
  assert.deepEqual(
    requests.map((request) => request.method),
    ['initialize', 'session/load'],
  );
  assert.equal(requests[1].params.sessionId, sessionId);
  assert.deepEqual(requests[1].params.mcpServers, []);
  rings.length = 0;
  await run();
  assert.equal(rings.at(-1), 1, 'headless step usage uses the window from the earlier lookup');
  assert.equal(commands.filter((args) => args[0] === 'acp').length, 1);
});

for (const [name, options] of [
  ['another session', { updated: 'unrelated' }],
  ['another model family', { loaded: 'gemini-4-argon-high' }],
  ['a failed load', { loadError: true }],
  ['an invalid size', { size: 0 }],
  ['a negative count', { used: -1 }],
  ['a different load response session', { loadedSession: 'unrelated' }],
]) {
  test(`#2041 an update from ${name} leaves the context unknown`, async () => {
    const { run, rings, requests, state } = fixture(options);
    await run();
    assert.equal(requests.at(-1)?.method, 'session/load');
    assert.ok(rings.every((percent) => percent === null));
    assert.equal(state.agyContextWindow, undefined);
  });
}

test('#2041 an older agy keeps the headless turn without starting ACP', async () => {
  const { run, commands, rings } = fixture({ version: '1.5.18' });
  await run();
  assert.equal(commands.length, 1);
  assert.deepEqual(rings, [null]);
});

test('#2041 a stalled ACP lookup stops the fake child and returns no context', async () => {
  let stopped = false;
  const lookup = agyContextLookup('agy', {
    cwd: tempDir('postbox-agy-context-stall-'),
    env: {},
    sessionId,
    model,
    timeoutMs: 10,
    spawnImpl: () => {
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
      child.kill = () => {
        stopped = true;
        child.emit('close', null);
      };
      return child;
    },
  });
  assert.equal(await lookup, null);
  assert.equal(stopped, true);
});

test('#2041 replacing the session or the reported model requires a fresh ACP lookup', async () => {
  const { run, rings, state, commands } = fixture();
  await run();
  for (const changed of [{ sessionId: 'old-session' }, { model: 'gemini-4-argon-medium' }]) {
    Object.assign(state.agyContextWindow, changed);
    await run();
    assert.equal(rings.at(-1), 1);
  }
  assert.equal(commands.filter((args) => args[0] === 'acp').length, 3);
  assert.equal(state.agyContextWindow.sessionId, sessionId);
  assert.equal(state.agyContextWindow.model, model);
});

test('#2041 the headless turn waits for the ACP process to exit before reporting context', async () => {
  let exited = false;
  const { run, rings } = fixture({
    stopProbeChild: (child) =>
      setImmediate(() => {
        exited = true;
        child.emit('exit', null, 'SIGTERM');
      }),
  });
  await run();
  assert.equal(exited, true, 'the ACP process has released the session before the turn returns');
  assert.equal(rings.at(-1), 1);
});
