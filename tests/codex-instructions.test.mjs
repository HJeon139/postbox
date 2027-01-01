// Codex’s thread protocol accepts developerInstructions on start, resume and fork.
// A turn/start settings object does not deliver Postbox’s persona or writing guide.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { fakeAppServer } from './codex-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

// Fixed paths under /tmp outlive the run and collide between users (#823); each is a temp folder of this file’s.
const CODEX_DIR = tempDir('postbox-codex-instructions-');

function context(state) {
  return {
    persona: { handle: 'coder', backend: 'codex', instructions: 'Keep handoffs readable.', permissionMode: 'auto' },
    project: { folder: CODEX_DIR },
    handles: ['coder', 'reviewer'],
    state,
    signal: new AbortController().signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=instructions',
    text() {},
    activity() {},
    status() {},
    checkpoint() {},
    pathOf: () => null,
    saveState: (patch) => Object.assign(state, patch),
  };
}

for (const [name, state, method] of [
  ['a new thread', {}, 'thread/start'],
  ['a resumed thread', { codexThreadId: 'thr_existing' }, 'thread/resume'],
  ['a forked thread', { fork: { threadId: 'thr_parent', turnId: 'turn_parent' } }, 'thread/fork'],
]) {
  test(`Postbox’s persona and Markdown handoff instructions reach ${name} through the supported field`, async () => {
    const seen = [];
    const adapter = new CodexAdapter({ spawnImpl: () => fakeAppServer(seen) });
    await adapter.deliver({}, { kind: 'user', text: 'Hand off the fix.' }, context(structuredClone(state)));
    const opened = seen.find((request) => request.method === method);
    const guide = opened.params.developerInstructions;
    assert.equal(typeof guide, 'string', 'developerInstructions belongs on the thread request');
    assert.match(guide, /Keep handoffs readable\./);
    assert.match(guide, /## How you write here/);
    assert.match(guide, /tools\.mcp__postbox__read_message/, 'the name Codex calls a Postbox tool by (#2939)');
    assert.match(guide, /commentary|progress updates/);
    assert.match(guide, /\*\*Handoff: ready for review\*\*\n\n- \*\*Change:\*\*/);
    const turn = seen.find((request) => request.method === 'turn/start');
    assert.equal('settings' in turn.params, false, 'unsupported turn settings cannot carry the guide');
    assert.ok(turn.params.input[0].text.startsWith('Hand off the fix.'));
  });
}

test('resuming an existing thread uses the persona version supplied by the runtime', async () => {
  const seen = [];
  const state = {};
  const ctx = context(state);
  const adapter = new CodexAdapter({ spawnImpl: () => fakeAppServer(seen) });
  await adapter.deliver({}, { kind: 'user', text: 'First turn.' }, ctx);
  ctx.persona.instructions = 'Use concise Markdown in every handoff.';
  await adapter.deliver({}, { kind: 'user', text: 'Continue.' }, ctx);
  const resumed = seen.find((request) => request.method === 'thread/resume');
  assert.equal(resumed.params.threadId, 'thr_fake');
  assert.match(resumed.params.developerInstructions, /Use concise Markdown in every handoff\./);
  assert.doesNotMatch(resumed.params.developerInstructions, /Keep handoffs readable\./);
});

// A resume that returns the thread's whole history can outgrow a host's 8 MiB line, and then never answers (#1705).
// Recorded with codex-cli 0.171.0.978: with excludeTurns the answer keeps its thread id and model, lists no turns, and
// Codex sends no deprecationNotice for full-history hydration.
test('resuming a thread asks Codex for no past turns, as a fork does', async () => {
  const seen = [];
  const adapter = new CodexAdapter({ spawnImpl: () => fakeAppServer(seen) });
  await adapter.deliver({}, { kind: 'user', text: 'Continue.' }, context({ codexThreadId: 'thr_existing' }));
  const resumed = seen.find((request) => request.method === 'thread/resume');
  assert.equal(resumed.params.threadId, 'thr_existing');
  assert.equal(resumed.params.excludeTurns, true, 'the resume answer must not carry the thread’s history');
});

// Before the fix the turn waited for that answer for good; the timeout makes that a failure, not a hung run.
test('a resume answer the host had to leave out fails the turn, and stops the app-server holding the thread (#1705)', { timeout: 5000 }, async () => {
  const seen = [];
  let killed = false;
  const adapter = new CodexAdapter({
    spawnImpl: () => {
      const child = fakeAppServer(seen, { cut: (r) => r.method === 'thread/resume' });
      const kill = child.kill;
      child.kill = (sig) => {
        killed = true;
        return kill(sig);
      };
      return child;
    },
  });
  const turn = adapter.deliver({}, { kind: 'user', text: 'Continue.' }, context({ codexThreadId: 'thr_existing' }));
  await assert.rejects(turn, /thread\/resume.*too long to send from the host/);
  assert.equal(
    seen.some((r) => r.method === 'turn/start'),
    false,
    'no turn starts on a thread it never opened',
  );
  assert.ok(killed, 'the app-server is stopped, so it no longer holds the thread');
});

// Once Codex says the turn started, a line the host left out is the turn's own output, which the host notes in the
// conversation itself; it isn't an answer Postbox waits for, so the turn goes on (#1705, hydrant-critic's P3).
test('a line the host leaves out after turn/started doesn’t fail the turn, even with turn/start’s answer still to come', { timeout: 5000 }, async () => {
  const seen = [];
  const adapter = new CodexAdapter({
    spawnImpl: () =>
      fakeAppServer(seen, {
        beforeStarted: async (child, answer) => {
          child.stdout.write(`${JSON.stringify({ method: 'turn/started', params: { turn: { id: 'turn_fake' } } })}\n`);
          for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); // the adapter reads that line
          // While turn/start's answer is still pending: a long command output the host had to leave out.
          child.emit('cut', { offset: 0, next: 9_000_000 });
          answer();
        },
      }),
  });
  await adapter.deliver({}, { kind: 'user', text: 'Continue.' }, context({ codexThreadId: 'thr_existing' }));
  assert.ok(
    seen.some((r) => r.method === 'turn/start'),
    'the turn started, and ended as Codex completed it',
  );
});

for (const [platform, permissionMode, shown, sandbox] of [
  ['darwin', 'auto', true, 'workspaceWrite'],
  ['darwin', 'ask', true, 'readOnly'],
  ['darwin', 'acceptEdits', true, 'workspaceWrite'],
  ['darwin', 'bypass', false, 'dangerFullAccess'],
  ['linux', 'auto', false, 'workspaceWrite'],
]) {
  test(`#2038: Codex’s browser guidance on ${platform} in ${permissionMode}`, async () => {
    const seen = [];
    const ctx = context({ codexThreadId: 'thr_existing' });
    ctx.persona.permissionMode = permissionMode;
    const adapter = new CodexAdapter({ platform, spawnImpl: () => fakeAppServer(seen) });
    await adapter.deliver({}, { kind: 'user', text: 'Verify the tests.' }, ctx);
    const { input, sandboxPolicy } = seen.find((request) => request.method === 'turn/start').params;
    assert.equal(input[0].text.includes('require_escalated'), shown);
    assert.equal(sandboxPolicy.type, sandbox);
  });
}

test('#2038: local browser advice requests approval once, and again after a mode change', async () => {
  const seen = [];
  const ctx = context({ codexThreadId: 'thr_existing' });
  const adapter = new CodexAdapter({ platform: 'darwin', spawnImpl: () => fakeAppServer(seen) });
  const message = { kind: 'user', text: 'Verify the browser specs.' };
  for (const permissionMode of ['auto', 'auto', 'acceptEdits', 'ask', 'bypass', 'auto']) {
    ctx.persona.permissionMode = permissionMode;
    await adapter.deliver({}, message, ctx);
  }
  const turns = seen.filter(({ method }) => method === 'turn/start').map(({ params }) => params);
  assert.match(turns[0].input[0].text, /approval for that exact command with sandbox_permissions set to require_escalated/);
  assert.match(turns[0].input[0].text, /If the request is refused, use CI if this project has browser checks there/);
  assert.deepEqual(
    turns.map(({ input }) => input[0].text.includes('require_escalated')),
    [true, false, true, true, false, true],
  );
  assert.deepEqual(
    turns.map(({ approvalsReviewer }) => approvalsReviewer),
    ['auto_review', 'auto_review', 'user', 'user', 'user', 'auto_review'],
  );
});

test('#2038: a different Codex thread gets the browser advice in the same approval mode', async () => {
  const seen = [];
  const ctx = context({ codexThreadId: 'thr_existing' });
  const adapter = new CodexAdapter({ platform: 'darwin', spawnImpl: () => fakeAppServer(seen) });
  const message = { kind: 'user', text: 'Verify the browser specs.' };
  await adapter.deliver({}, message, ctx);
  delete ctx.state.codexThreadId;
  await adapter.deliver({}, message, ctx);
  const turns = seen.filter(({ method }) => method === 'turn/start').map(({ params }) => params);
  assert.deepEqual(
    turns.map(({ threadId }) => threadId),
    ['thr_existing', 'thr_fake'],
  );
  for (const { input } of turns) assert.match(input[0].text, /require_escalated/);
});

test('#2038: a refused Codex turn start does not mark the browser advice as delivered', async () => {
  const seen = [];
  const ctx = context({ codexThreadId: 'thr_existing' });
  const adapter = new CodexAdapter({
    platform: 'darwin',
    spawnImpl: () =>
      fakeAppServer(seen, {
        beforeStarted: seen.length
          ? null
          : (child) => {
              // Reject the request itself, before the server accepts any turn input.
              const { id } = seen.at(-1);
              child.stdout.write(JSON.stringify({ id, error: { code: -32602, message: 'Invalid turn settings' } }) + '\n');
            },
      }),
  });
  const message = { kind: 'user', text: 'Verify the browser specs.' };
  await assert.rejects(adapter.deliver({}, message, ctx), /Invalid turn settings/);
  await adapter.deliver({}, message, ctx);
  const turns = seen.filter(({ method }) => method === 'turn/start');
  assert.equal(turns.length, 2);
  for (const { params } of turns) assert.match(params.input[0].text, /require_escalated/);
});
