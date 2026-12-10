// #2118: optional Codex model_context_window setting on local and remote launches, validation of unsupported values
// and models, and surfacing Codex’s reported context window in session facts without inferring it from the model name.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { codexContextWindowArgs } from '../server/adapters/codex-network.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { adapterContext } from '../server/turn-context.mjs';
import { factsText, runsWith, selectBackend } from '../shared/agent-facts.mjs';
import { EXTENDED_CODEX_CONTEXT_WINDOW, formatContextWindow } from '../shared/codex-context.mjs';
import { codexOnHost, linkTo, ready, context as remoteContext, sent } from './codex-remote-fixture.mjs';
import { createFakeDaemon } from './fake-daemon.mjs';
import { tempDir } from './temp-dirs.mjs';

/** Spawns a minimal fake Codex app-server that answers initialize, thread/start, turn/start and emits tokenUsage. */
function fakeCodexSpawn(recordedArgs, reportedWindow) {
  return (_bin, args) => {
    recordedArgs.push(args);
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      pid: 99999,
      kill() {
        child.emit('close', 0, null);
      },
    });
    let buf = '';
    const send = (obj) => child.stdout.write(`${JSON.stringify(obj)}\n`);
    child.stdin.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') send({ id: msg.id, result: { userAgent: 'codex-test' } });
        if (msg.method === 'mcpServerStatus/list') send({ id: msg.id, result: { data: [] } });
        if (msg.method === 'skills/extraRoots/set') send({ id: msg.id, result: {} });
        if (msg.method === 'thread/start') send({ id: msg.id, result: { thread: { id: 'th_1' } } });
        if (msg.method === 'turn/start') {
          send({ id: msg.id, result: { turn: { id: 'tu_1', model: 'openai.gpt-6-sol', effort: 'medium' } } });
          // Two tokenUsage updates with the same window: ctx.reported should fire only once.
          send({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { inputTokens: 50_000 }, modelContextWindow: reportedWindow } } });
          send({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { inputTokens: 105_000 }, modelContextWindow: reportedWindow } } });
          send({ method: 'turn/completed', params: { turn: { id: 'tu_1', status: 'completed', model: 'openai.gpt-6-sol' } } });
          child.stdout.end();
          child.emit('close', 0, null);
        }
      }
    });
    return child;
  };
}

test('#2118: local Codex launch passes -c model_context_window when set, omits it when unset, and reports the window from tokenUsage', async () => {
  const workRoot = tempDir('pb-2118-local-');
  const seen = [];
  const reported = [];
  const statuses = [];
  const adapter = new CodexAdapter({ workRoot, spawnImpl: fakeCodexSpawn(seen, EXTENDED_CODEX_CONTEXT_WINDOW) });
  const baseCtx = (persona) => ({
    persona,
    project: null,
    state: {},
    mcpUrl: 'http://127.0.0.1:4173/mcp',
    guide: 'guide',
    handles: ['gpt'],
    signal: new AbortController().signal,
    status: (s) => statuses.push(s),
    reported: (r) => reported.push(r),
    saveState: () => {},
  });
  await adapter.deliver(
    {},
    { kind: 'user', text: 'hi' },
    baseCtx({ id: 'pe_1', handle: 'gpt', backend: 'codex', model: 'openai.gpt-6-sol', effort: 'medium', contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW }),
  );
  assert.ok(seen[0].includes(`model_context_window=${EXTENDED_CODEX_CONTEXT_WINDOW}`));
  assert.deepEqual(
    reported.filter((r) => 'contextWindow' in r),
    [{ contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW }],
    'reports contextWindow once when unchanged across multiple tokenUsage events',
  );
  assert.ok(statuses.some((s) => s.ctx === 10));

  // Custom valid integer (non-1,050,000) is forwarded verbatim, not hard-coded.
  const customSeen = [];
  const adapterCustom = new CodexAdapter({ workRoot, spawnImpl: fakeCodexSpawn(customSeen, 512_000) });
  await adapterCustom.deliver(
    {},
    { kind: 'user', text: 'hi' },
    baseCtx({ id: 'pe_3', handle: 'gpt3', backend: 'codex', model: 'openai.gpt-6-sol', effort: 'medium', contextWindow: 512_000 }),
  );
  assert.ok(customSeen[0].includes('model_context_window=512000'));

  // Unset: no model_context_window flag is passed, preserving Codex’s user config / default.
  const unsetSeen = [];
  const adapter2 = new CodexAdapter({ workRoot, spawnImpl: fakeCodexSpawn(unsetSeen, 258_400) });
  await adapter2.deliver(
    {},
    { kind: 'user', text: 'hi' },
    baseCtx({ id: 'pe_2', handle: 'gpt2', backend: 'codex', model: 'openai.gpt-6-sol', effort: 'medium', contextWindow: null }),
  );
  assert.ok(!unsetSeen[0].some((a) => a.includes('model_context_window')));
  assert.deepEqual(codexContextWindowArgs({ contextWindow: null }), []);
});

test('#2118: remote Codex launch passes -c model_context_window when set and omits it when unset', async () => {
  const launchWith = async (contextWindow) => {
    const d = createFakeDaemon({ autoEnd: false, lines: [] });
    const link = linkTo(d);
    await ready(link);
    const host = codexOnHost(d);
    const adapter = new CodexAdapter({ workRoot: tempDir('pb-2118-rem-') });
    const { ctx } = remoteContext(link);
    ctx.persona.backend = 'codex';
    ctx.persona.model = 'openai.gpt-6-sol';
    ctx.persona.contextWindow = contextWindow;
    await adapter.deliver({}, { kind: 'user', text: 'Say hello.' }, ctx);
    host.stop();
    const [start] = sent(d, 'start');
    return start.argv;
  };

  const withExt = await launchWith(EXTENDED_CODEX_CONTEXT_WINDOW);
  assert.ok(withExt.includes(`model_context_window=${EXTENDED_CODEX_CONTEXT_WINDOW}`));

  const withCustom = await launchWith(512_000);
  assert.ok(withCustom.includes('model_context_window=512000'));

  const withDefault = await launchWith(null);
  assert.ok(!withDefault.some((a) => a.includes('model_context_window')));
});

function makeRuntime() {
  const store = new Store(null);
  const workRoot = tempDir('pb-2118-val-');
  const adapters = new AdapterRegistry().register(new CodexAdapter({ workRoot })).register(new ClaudeCodeAdapter({ bin: 'claude', workRoot }));
  const rt = new Runtime({ store, adapters, config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 } });
  return { store, rt };
}

test('#2118: persona validation rejects unsupported values and non-Codex backends on create and update, and allows any Codex model', () => {
  const { rt } = makeRuntime();
  try {
    assert.throws(
      () => rt.createPersona({ handle: 'cl', backend: 'claude-code', model: 'claude-opus-5-5', contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW }),
      /only supported for Codex/,
    );
    for (const bad of [0, -1, 1000, 2_000_000, 100_000.5, '1050000']) {
      assert.throws(() => rt.createPersona({ handle: 'bad', backend: 'codex', model: 'openai.gpt-6-sol', contextWindow: bad }), /whole number of tokens/);
    }
    // Owner decision (10 Dec 2026): Extended is allowed on every Codex model, `auto` and custom ids included.
    const pAuto = rt.createPersona({ handle: 'sol_auto', backend: 'codex', model: 'auto', contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW });
    assert.equal(pAuto.contextWindow, EXTENDED_CODEX_CONTEXT_WINDOW);
    const pCustom = rt.createPersona({ handle: 'sol_custom', backend: 'codex', model: 'custom-model', contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW });
    assert.equal(pCustom.contextWindow, EXTENDED_CODEX_CONTEXT_WINDOW);
    const p = rt.createPersona({ handle: 'sol', backend: 'codex', model: 'openai.gpt-6-sol', contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW });
    for (const bad of [0, -1, 1000, 2_000_000, 100_000.5, '1050000']) {
      assert.throws(() => rt.updatePersona(p.id, { contextWindow: bad }), /whole number of tokens/);
    }
    const cl = rt.createPersona({ handle: 'cl_ok', backend: 'claude-code', model: 'claude-opus-5-5' });
    assert.throws(() => rt.updatePersona(cl.id, { contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW }), /only supported for Codex/);
    assert.throws(
      () => rt.updatePersona(p.id, { backend: 'claude-code', model: 'claude-opus-5-5', contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW }),
      /only supported for Codex/,
    );
  } finally {
    rt.stopMirrors();
  }
});

test('#2118: session persists reported contextWindow without redundant patches and clears it on backend-only move off Codex', () => {
  const { store, rt } = makeRuntime();
  try {
    const p = rt.createPersona({ handle: 'sol', backend: 'codex', model: 'openai.gpt-6-sol', contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW });
    store.emit('project', { id: 'pr_1', name: 'P' });
    const thread = rt.createThread({ projectId: 'pr_1', title: 'T', personaIds: [p.id] });
    const se = Object.values(store.state.sessions).find((s) => s.threadId === thread.id && s.personaId === p.id);
    const turn = { id: 'tu_live', sessionId: se.id, threadId: thread.id, closed: false, abort: new AbortController(), allowOnce: [] };
    const ctx = adapterContext(rt, se, turn);
    ctx.reported({ model: 'openai.gpt-6-sol', contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW });
    assert.equal(store.state.sessions[se.id].lastContextWindow, EXTENDED_CODEX_CONTEXT_WINDOW);
    const patches = [];
    const origEmit = store.emit.bind(store);
    store.emit = (type, data) => {
      if (type === 'session.patch') patches.push(data);
      return origEmit(type, data);
    };
    ctx.reported({ contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW });
    store.emit = origEmit;
    assert.equal(patches.length, 0, 'unchanged contextWindow emits no redundant session.patch');
    rt.updatePersona(p.id, { contextWindow: null });
    assert.equal(store.state.sessions[se.id].lastContextWindow, null);
    // Switching backend away from codex (even without changing model) clears contextWindow.
    rt.updatePersona(p.id, { contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW });
    assert.equal(rt.updatePersona(p.id, { backend: 'claude-code' }).contextWindow, null);
  } finally {
    rt.stopMirrors();
  }
});

test('#2118: UI facts show Codex’s reported context window, never inferred from model name, and forget it when changed', () => {
  const persona = { id: 'pe_1', handle: 'sol', backend: 'codex', model: 'openai.gpt-6-sol', effort: 'medium', contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW };
  const before = runsWith({ backend: 'codex' }, persona, {});
  assert.equal(before.contextWindow, null);
  assert.ok(!factsText(before).includes('context'));

  const after = runsWith({ backend: 'codex', lastModel: 'openai.gpt-6-sol', lastContextWindow: 258_400 }, persona, {});
  assert.equal(after.contextWindow, 258_400);
  assert.equal(formatContextWindow(258_400), '258k context');
  assert.equal(formatContextWindow(999_500), '1M context');
  assert.equal(formatContextWindow(1_050_000), '1.05M context');
  assert.ok(factsText(after).includes('258k context'));

  // selectBackend clears contextWindow when leaving Codex.
  const st = { backend: 'codex', model: 'openai.gpt-6-sol', effort: 'medium', contextWindow: EXTENDED_CODEX_CONTEXT_WINDOW };
  selectBackend(st, 'claude-code', {});
  assert.equal(st.contextWindow, null);
});
