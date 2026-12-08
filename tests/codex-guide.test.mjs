// A resumed or forked Codex thread gets the guide Postbox built for this turn (#2006). Codex drops the
// developerInstructions that thread/resume and thread/fork accept, so the adapter injects a changed guide as one
// developer message through thread/inject_items, and records which guide the thread has once turn/start is accepted.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { deliverCodexGuide, GUIDE_CHANGED } from '../server/adapters/codex-guide.mjs';
import { fakeAppServer } from './codex-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const CODEX_DIR = tempDir('postbox-codex-guide-');

/** A context with only what deliverCodexGuide reads. @param {any} state */
const guideCtx = (state = {}) => ({ state, saveState: (patch) => Object.assign(state, patch) });

/** A request function that records each call, and answers or throws as `answer` says. */
function recorder(answer = () => ({})) {
  const calls = [];
  const request = async (method, params) => {
    calls.push({ method, params });
    return answer(method, params);
  };
  return { calls, request };
}

test('a new thread already has its guide, so nothing is injected, and the start records it', async () => {
  const ctx = guideCtx();
  const { calls, request } = recorder();
  const remember = await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide one.', opened: 'start' });
  assert.deepEqual(calls, []);
  assert.equal(ctx.state.codexGuide, undefined, 'nothing is recorded before turn/start is accepted');
  remember();
  assert.equal(typeof ctx.state.codexGuide, 'string');
});

test('a resume to the guide the thread last got injects nothing', async () => {
  const ctx = guideCtx();
  const { calls, request } = recorder();
  (await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide one.', opened: 'start' }))();
  await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide one.', opened: 'resume' });
  assert.deepEqual(calls, []);
});

for (const [name, saved, opened] of [
  ['a resume to a changed guide', 'Guide one.', 'resume'],
  ['a resume with no guide on record', null, 'resume'],
  ['a fork, even to the same guide', 'Guide two.', 'fork'],
]) {
  test(`${name} injects the guide as one developer message`, async () => {
    const ctx = guideCtx();
    const { calls, request } = recorder();
    if (saved) (await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: saved, opened: 'start' }))();
    const remember = await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide two.', opened });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'thread/inject_items');
    assert.equal(calls[0].params.threadId, 'thr_a');
    assert.deepEqual(calls[0].params.items, [
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: `${GUIDE_CHANGED}\n\nGuide two.` }] },
    ]);
    remember();
    await deliverCodexGuide(ctx, request, { id: 'thr_a', guide: 'Guide two.', opened: 'resume' });
    assert.equal(calls.length, 1, 'once recorded, the next resume to the same guide injects nothing');
  });
}

test('a Codex without thread/inject_items runs on, records nothing, and logs each error once', async () => {
  const ctx = guideCtx();
  const lines = [];
  const log = (line) => lines.push(line);
  const { request } = recorder(() => {
    throw Object.assign(new Error('unknown method thread/inject_items'), { code: -32601 });
  });
  for (const guide of ['Guide one.', 'Guide two.']) {
    const remember = await deliverCodexGuide(ctx, request, { id: 'thr_a', guide, opened: 'resume', log });
    remember();
  }
  assert.equal(ctx.state.codexGuide, undefined, 'a guide that wasn’t delivered isn’t recorded');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /thread\/inject_items failed .*unknown method thread\/inject_items \(-32601\)/);
});

test('an error that isn’t Codex’s JSON-RPC answer still fails the turn', async () => {
  const { request } = recorder(() => {
    throw new Error('Codex app-server exited');
  });
  await assert.rejects(deliverCodexGuide(guideCtx(), request, { id: 'thr_a', guide: 'Guide.', opened: 'fork' }), /exited/);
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

const injects = (seen) => seen.filter((r) => r.method === 'thread/inject_items');

test('through the adapter, an edited persona reaches the resumed thread once, before its turn', async () => {
  const seen = [];
  const ctx = context({});
  const adapter = new CodexAdapter({ spawnImpl: () => fakeAppServer(seen) });
  await adapter.deliver({}, { kind: 'user', text: 'First turn.' }, ctx);
  assert.equal(injects(seen).length, 0, 'a new thread gets its guide as developerInstructions');

  await adapter.deliver({}, { kind: 'user', text: 'Same guide.' }, ctx);
  assert.equal(injects(seen).length, 0, 'an unchanged guide isn’t sent again');

  ctx.persona.instructions = 'Use concise Markdown in every handoff.';
  await adapter.deliver({}, { kind: 'user', text: 'Continue.' }, ctx);
  const [inject] = injects(seen);
  assert.ok(inject, 'the changed guide is injected');
  assert.equal(inject.params.threadId, 'thr_fake');
  assert.match(inject.params.items[0].content[0].text, /Use concise Markdown in every handoff\./);
  const order = seen.map((r) => r.method);
  assert.ok(order.lastIndexOf('thread/inject_items') < order.lastIndexOf('turn/start'), 'the guide goes in before the turn');

  await adapter.deliver({}, { kind: 'user', text: 'Again.' }, ctx);
  assert.equal(injects(seen).length, 1, 'once delivered, it isn’t sent again');
});

test('through the adapter, a refused turn/start delivers the guide again next time', async () => {
  const seen = [];
  const ctx = context({ codexThreadId: 'thr_existing' });
  let refuse = true;
  const adapter = new CodexAdapter({
    spawnImpl: () => fakeAppServer(seen, refuse ? { startError: { code: -32600, message: 'turn/start refused' } } : {}),
  });
  await assert.rejects(adapter.deliver({}, { kind: 'user', text: 'First.' }, ctx));
  assert.equal(injects(seen).length, 1);
  assert.equal(ctx.state.codexGuide, undefined, 'a guide whose turn never started isn’t recorded');
  refuse = false;
  await adapter.deliver({}, { kind: 'user', text: 'Second.' }, ctx);
  assert.equal(injects(seen).length, 2, 'so it goes in again');
});

test('through the adapter, a turn that started and then failed keeps the guide it got', async () => {
  const seen = [];
  const ctx = context({ codexThreadId: 'thr_existing' });
  let fail = true;
  const adapter = new CodexAdapter({ spawnImpl: () => fakeAppServer(seen, fail ? { error: 'model error' } : {}) });
  await adapter.deliver({}, { kind: 'user', text: 'First.' }, ctx).catch(() => {});
  fail = false;
  await adapter.deliver({}, { kind: 'user', text: 'Second.' }, ctx);
  assert.equal(injects(seen).length, 1, 'the injected guide is in the thread’s history, so it isn’t sent twice');
});
