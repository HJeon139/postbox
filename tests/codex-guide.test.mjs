// A resumed or forked Codex thread gets the guide Postbox built for this turn (#2006). Codex drops the
// developerInstructions that thread/resume and thread/fork accept, so the adapter injects a guide the thread doesn’t
// have as one developer message through thread/inject_items, and records which guide the thread has.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { codexTurnMapper } from '../server/adapters/codex-browser-guide.mjs';
import { deliverCodexGuide, GUIDE_CHANGED, guideAfterCompaction } from '../server/adapters/codex-guide.mjs';
import { openCodexThread } from '../server/adapters/codex-thread.mjs';
import { fakeAppServer } from './codex-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const CODEX_DIR = tempDir('postbox-codex-guide-');

/** A context with only what deliverCodexGuide reads, counting its state writes. @param {any} state */
function guideCtx(state = {}) {
  const ctx = {
    state,
    persona: { handle: 'coder' },
    writes: 0,
    saveState(patch) {
      ctx.writes++;
      Object.assign(state, patch);
    },
  };
  return ctx;
}

/** A request function that records each call, and answers or throws as `answer` says. */
function recorder(answer = (_method) => ({})) {
  const calls = [];
  const request = async (method, params) => {
    calls.push({ method, params });
    return answer(method, params);
  };
  return { calls, request };
}

const injected = (calls) => calls.filter((c) => c.method === 'thread/inject_items');

/** Starts thread `id` with `guide`, as a new thread records it. */
async function started(ctx, guide, id = 'thr_a') {
  await deliverCodexGuide(ctx, recorder().request, { id, guide, opened: 'start' });
}

test('a new thread already has its guide, so nothing is injected, and its start is recorded', async () => {
  const ctx = guideCtx();
  const { calls, request } = recorder();
  await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide one.', opened: 'start' });
  assert.deepEqual(calls, []);
  assert.equal(ctx.state.codexGuide.thread, 'thr_a');
  assert.equal(ctx.state.codexGuide.start, ctx.state.codexGuide.now);
});

test('a resume to the guide the thread has injects nothing and writes no state', async () => {
  const ctx = guideCtx();
  await started(ctx, 'Guide one.');
  const writes = ctx.writes;
  const { calls, request } = recorder();
  await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide one.', opened: 'resume' });
  assert.deepEqual(calls, []);
  assert.equal(ctx.writes, writes, 'a turn with nothing new writes no state');
});

for (const [name, setup] of [
  ['a resume to a changed guide', (ctx) => started(ctx, 'Guide one.')],
  ['a resume with no record', async () => {}],
  ['a resume of a thread the record isn’t for', (ctx) => started(ctx, 'Guide two.', 'thr_other')],
]) {
  test(`${name} injects the guide as one developer message, recorded once Codex answers`, async () => {
    const ctx = guideCtx();
    await setup(ctx);
    const { calls, request } = recorder();
    await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide two.', opened: 'resume' });
    assert.deepEqual(calls, [
      {
        method: 'thread/inject_items',
        params: {
          threadId: 'thr_a',
          items: [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: `${GUIDE_CHANGED}\n\nGuide two.` }] }],
        },
      },
    ]);
    await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide two.', opened: 'resume' });
    assert.equal(injected(calls).length, 1, 'recorded when Codex answered, so the next resume sends nothing');
  });
}

test('a fork from a thread that never had a guide injected inherits its record, and sends the same guide nothing', async () => {
  const ctx = guideCtx();
  await started(ctx, 'Guide one.');
  const { calls, request } = recorder();
  await deliverCodexGuide(ctx, request, { id: 'thr_fork', guide: 'Guide one.', opened: 'fork', sourceThreadId: 'thr_a' });
  assert.deepEqual(calls, []);
  assert.equal(ctx.state.codexGuide.thread, 'thr_fork');
  await deliverCodexGuide(ctx, request, { id: 'thr_fork2', guide: 'Guide two.', opened: 'fork', sourceThreadId: 'thr_fork' });
  assert.equal(injected(calls).length, 1, 'a changed guide is injected into a fork');
});

test('a fork from a thread that had a guide injected injects, since the fork may be cut before it', async () => {
  const ctx = guideCtx();
  await started(ctx, 'Guide one.');
  const { calls, request } = recorder();
  await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide two.', opened: 'resume' });
  await deliverCodexGuide(ctx, request, { id: 'thr_fork', guide: 'Guide two.', opened: 'fork', sourceThreadId: 'thr_a' });
  assert.deepEqual(
    injected(calls).map((c) => c.params.threadId),
    ['thr_a', 'thr_fork'],
  );
});

test('a /compact turn injects nothing, even with no record', async () => {
  const ctx = guideCtx();
  const { calls, request } = recorder();
  await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide.', opened: 'resume', compact: true });
  assert.deepEqual(calls, []);
});

test('after a compaction the thread has its start guide again: the same guide sends nothing, an edited one goes in', async () => {
  const ctx = guideCtx();
  await started(ctx, 'Guide one.');
  const { calls, request } = recorder();
  await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide two.', opened: 'resume' });
  Object.assign(ctx.state, guideAfterCompaction(ctx.state));
  await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide one.', opened: 'resume' });
  assert.equal(injected(calls).length, 1, 'the start guide survives a compaction');
  await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide two.', opened: 'resume' });
  assert.equal(injected(calls).length, 2, 'an injected guide may not, so it goes in again');
  assert.deepEqual(guideAfterCompaction({}), {}, 'no record, no patch');
});

test('a turn that completes a compaction applies it to the guide record', async () => {
  const state = { codexGuide: { thread: 'thr_a', start: 'aaa', now: 'bbb' } };
  const saved = [];
  const lines = { close() {}, on() {} };
  const mapper = codexTurnMapper(
    { state, saveState: (patch) => saved.push(patch), text() {}, activity() {}, status() {}, compaction() {}, checkpoint() {} },
    /** @type {any} */ (lines),
  );
  mapper.push({ method: 'item/completed', params: { item: { type: 'contextCompaction' } } });
  await mapper.close();
  assert.deepEqual(saved.at(-1).codexGuide, { thread: 'thr_a', start: 'aaa', now: 'aaa' });
});

test('a Codex that refuses inject_items runs on, records nothing, and logs each code once, naming the agent', async () => {
  const ctx = guideCtx();
  const lines = [];
  const log = (line) => lines.push(line);
  const { request } = recorder(() => {
    throw Object.assign(new Error('unknown method thread/inject_items'), { code: -32601 });
  });
  for (const [guide, opened] of [
    ['Guide one.', 'fork'],
    ['Guide two.', 'resume'],
  ])
    await deliverCodexGuide(ctx, request, { id: 'thr_a', guide, opened, log });
  assert.equal(ctx.state.codexGuide, undefined, 'a guide that wasn’t delivered isn’t recorded');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^Postbox couldn’t give coder’s forked Codex thread its current guide: .*unknown method thread\/inject_items”, -32601/);
});

test('an error that isn’t Codex’s JSON-RPC answer still fails the turn', async () => {
  const { request } = recorder(() => {
    throw new Error('Codex app-server exited');
  });
  await assert.rejects(deliverCodexGuide(guideCtx(), request, { id: 'thr_a', guide: 'Guide.', opened: 'fork' }), /exited/);
});

test('a resume answered without a thread id still gets its guide, on the thread it resumed', async () => {
  const ctx = { ...guideCtx(), remote: null, persona: { handle: 'coder', skillsOff: [] }, signal: new AbortController().signal };
  const { calls, request } = recorder((method) => (method === 'thread/resume' ? {} : {}));
  await openCodexThread(ctx, request, { sourceThreadId: 'thr_a', cwd: '/work', openConfig: { developerInstructions: 'Guide.' } });
  assert.equal(injected(calls)[0]?.params.threadId, 'thr_a');
});

function context(state) {
  return {
    persona: { handle: 'coder', backend: 'codex', instructions: 'Keep handoffs readable.', permissionMode: 'auto' },
    project: { folder: CODEX_DIR },
    handles: ['coder', 'reviewer'],
    state,
    signal: new AbortController().signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=guide',
    text() {},
    activity() {},
    status() {},
    checkpoint() {},
    pathOf: () => null,
    saveState: (patch) => Object.assign(state, patch),
  };
}

const sent = (seen) => seen.filter((r) => r.method === 'thread/inject_items');

test('through the adapter, an edited persona reaches the resumed thread once, before its turn', async () => {
  const seen = [];
  const ctx = context({});
  const adapter = new CodexAdapter({ spawnImpl: () => fakeAppServer(seen) });
  await adapter.deliver({}, { kind: 'user', text: 'First turn.' }, ctx);
  assert.equal(sent(seen).length, 0, 'a new thread gets its guide as developerInstructions');

  await adapter.deliver({}, { kind: 'user', text: 'Same guide.' }, ctx);
  assert.equal(sent(seen).length, 0, 'an unchanged guide isn’t sent again');

  ctx.persona.instructions = 'Use concise Markdown in every handoff.';
  await adapter.deliver({}, { kind: 'user', text: 'Continue.' }, ctx);
  const [inject] = sent(seen);
  assert.ok(inject, 'the changed guide is injected');
  assert.equal(inject.params.threadId, 'thr_fake');
  assert.match(inject.params.items[0].content[0].text, /Use concise Markdown in every handoff\./);
  const order = seen.map((r) => r.method);
  assert.ok(order.lastIndexOf('thread/inject_items') < order.lastIndexOf('turn/start'), 'the guide goes in before the turn');

  await adapter.deliver({}, { kind: 'user', text: 'Again.' }, ctx);
  assert.equal(sent(seen).length, 1, 'once delivered, it isn’t sent again');
});

test('through the adapter, a refused turn/start doesn’t send the guide again: Codex kept the first copy', async () => {
  const seen = [];
  const ctx = context({ codexThreadId: 'thr_existing' });
  let refuse = true;
  const adapter = new CodexAdapter({
    spawnImpl: () => fakeAppServer(seen, refuse ? { startError: { code: -32600, message: 'turn/start refused' } } : {}),
  });
  await assert.rejects(adapter.deliver({}, { kind: 'user', text: 'First.' }, ctx));
  refuse = false;
  await adapter.deliver({}, { kind: 'user', text: 'Second.' }, ctx);
  assert.equal(sent(seen).length, 1);
});

test('through the adapter, a Codex that refuses inject_items still runs the turn', async () => {
  const seen = [];
  const ctx = context({ codexThreadId: 'thr_existing' });
  const adapter = new CodexAdapter({ spawnImpl: () => fakeAppServer(seen, { injectError: { code: -32602, message: 'not supported' } }) });
  await adapter.deliver({}, { kind: 'user', text: 'Go.' }, ctx);
  assert.equal(sent(seen).length, 1);
  assert.ok(
    seen.some((r) => r.method === 'turn/start'),
    'the turn starts on the guide the thread has',
  );
  assert.equal(ctx.state.codexGuide, undefined);
});
