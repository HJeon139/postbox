import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createAgyMapper } from '../server/adapters/antigravity-cli.mjs';
import { createStreamMapper } from '../server/adapters/claude-stream.mjs';
import { createCodexMapper } from '../server/adapters/codex.mjs';
import { agyContextPercent, agyWindowFor, codexContextPercent, shareOf, windowFor } from '../server/adapters/context-usage.mjs';
import { moveSubagent } from '../server/harness-tools.mjs';
import { setup } from './side-threads-fixture.mjs';

test('new sessions initialize with ctx: null instead of 2%', () => {
  const { alpha, beta } = setup();
  assert.equal(alpha.ctx, null);
  assert.equal(beta.ctx, null);
});

test('a model’s window is assumed by its family, so one not out yet has it from its first turn', () => {
  // No version is named here or in the code: a name below that no one has released is the point.
  for (const model of ['gemini-4-hydrogen-medium', 'gemini-pro-orchestrator', 'gemini-9-new']) assert.equal(agyWindowFor(model), 1_000_000, model);
  // What agy gives another provider’s model is its own choice, and it doesn’t say.
  for (const model of ['claude-opus-5-5-high', 'my-gemini-copy', 'unknown-model', null]) assert.equal(agyWindowFor(model), null, String(model));
  for (const model of ['claude-opus-5-5', 'claude-haiku-5-5', 'claude-novel-7']) assert.equal(windowFor(model), 1_000_000, model);
  assert.equal(windowFor('unknown-model'), 200_000, 'the smaller one, where nothing is known');
});

test('no model’s version decides its window: the code names families only', () => {
  const code = readFileSync(new URL('../server/adapters/context-usage.mjs', import.meta.url), 'utf8');
  assert.deepEqual(code.match(/(?:gemini|claude|gpt)-[a-z-]*\d[\w.-]*/g), null);
});

test('Antigravity’s context share counts cached reads', () => {
  // Uncached prompt only
  assert.equal(agyContextPercent({ input_tokens: 10_000, cache_read_tokens: 0 }, 1_000_000), 1);
  assert.equal(agyContextPercent(null, 1_000_000), null);
  assert.equal(agyContextPercent({ input_tokens: 100 }, null), null);
});

test('agy’s prompt is its uncached input plus its cached reads, as a recorded step shows', () => {
  // error-after-refusal.jsonl, step 32: total_tokens is input plus output, so cached reads come on top of input.
  const step = readFileSync(new URL('./fixtures/antigravity-cli/error-after-refusal.jsonl', import.meta.url), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l).step_update)
    .find((u) => u?.step_index === 32);
  const { usage } = step;
  assert.deepEqual([usage.input_tokens, usage.output_tokens, usage.cache_read_tokens, usage.total_tokens], [2682, 248, 20545, 2930]);
  assert.equal(usage.input_tokens + usage.output_tokens, usage.total_tokens);
  // 2,682 + 20,545 = 23,227 of 1,000,000.
  assert.equal(agyContextPercent(usage, 1_000_000), 2);
});

test('a token count that isn’t a finite, non-negative number makes context unknown, never 100% or NaN', () => {
  for (const bad of ['2787', Number.NaN, Number.POSITIVE_INFINITY, -1, {}, true]) {
    assert.equal(agyContextPercent({ input_tokens: bad, cache_read_tokens: 23525 }, 1_000_000), null, String(bad));
    assert.equal(agyContextPercent({ input_tokens: 2787, cache_read_tokens: bad }, 1_000_000), null, String(bad));
    assert.equal(codexContextPercent(bad, 475_000), null, String(bad));
    assert.equal(codexContextPercent(47_500, bad), null, String(bad));
  }
  // JSON can carry a number too large to be finite.
  assert.equal(codexContextPercent(JSON.parse('{"n":1e400}').n, 475_000), null);
});

test('Codex calculates active context percentage from reported modelContextWindow', () => {
  assert.equal(codexContextPercent(47_500, 475_000), 10);
  assert.equal(codexContextPercent(106_596, 475_000), 22);
  assert.equal(codexContextPercent(null, 475_000), null);
  assert.equal(codexContextPercent(10_000, null), null);
});

test('Antigravity mapper emits ctx status from step_update usage', () => {
  const statusUpdates = [];
  const ctx = {
    status: (patch) => statusUpdates.push(patch),
    activity: () => {},
    text: () => {},
    persona: { model: 'gemini-4-argon-medium' },
  };
  const mapper = createAgyMapper(ctx);
  mapper.push({
    event: 'step_update',
    step_update: {
      step_type: 'agent_response',
      usage: { input_tokens: 50_000, cache_read_tokens: 50_000 },
    },
  });

  const ctxUpdates = statusUpdates.filter((x) => typeof x.ctx === 'number');
  assert.equal(ctxUpdates.length, 1);
  assert.equal(ctxUpdates[0].ctx, 10);
});

test('Antigravity mapper clears context status when model window is unknown', () => {
  const statusUpdates = [];
  const ctx = {
    status: (patch) => statusUpdates.push(patch),
    activity: () => {},
    text: () => {},
    persona: { model: 'custom-unlisted-model' },
  };
  const mapper = createAgyMapper(ctx);
  assert.ok(statusUpdates.some((x) => x.ctx === null));

  mapper.push({
    event: 'step_update',
    step_update: {
      step_type: 'agent_response',
      usage: { input_tokens: 50_000, cache_read_tokens: 50_000 },
    },
  });
  assert.ok(statusUpdates.some((x) => x.ctx === null));
});

test('Codex mapper emits ctx status from thread/tokenUsage/updated with generated shape', () => {
  const statusUpdates = [];
  const ctx = {
    status: (patch) => statusUpdates.push(patch),
    activity: () => {},
    text: () => {},
    persona: { model: 'gpt-6.1-sol' },
  };
  const mapper = createCodexMapper(ctx);
  mapper.push({
    method: 'thread/tokenUsage/updated',
    params: {
      threadId: 'thr_1',
      turnId: 'turn_1',
      tokenUsage: {
        total: { totalTokens: 107088, inputTokens: 106596, cachedInputTokens: 103680, cacheWriteInputTokens: 0, outputTokens: 492, reasoningOutputTokens: 12 },
        last: { totalTokens: 107088, inputTokens: 106596, cachedInputTokens: 103680, cacheWriteInputTokens: 0, outputTokens: 492, reasoningOutputTokens: 12 },
        modelContextWindow: 475000,
      },
    },
  });

  const ctxUpdates = statusUpdates.filter((x) => typeof x.ctx === 'number');
  assert.equal(ctxUpdates.length, 1);
  assert.equal(ctxUpdates[0].ctx, 22);

  // When modelContextWindow is null, clear ctx
  mapper.push({
    method: 'thread/tokenUsage/updated',
    params: {
      threadId: 'thr_1',
      turnId: 'turn_1',
      tokenUsage: {
        total: { totalTokens: 500, inputTokens: 500, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 },
        last: { totalTokens: 500, inputTokens: 500, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 },
        modelContextWindow: null,
      },
    },
  });
  assert.ok(statusUpdates.some((x) => x.ctx === null));
});

test('Antigravity’s ring keeps the last step’s context at the turn’s end, not the whole turn’s total', () => {
  // The result’s usage adds up every model call in the turn; it’s the context only when no step reported its own.
  const lines = readFileSync(new URL('./fixtures/antigravity-cli/error-after-reply.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  /** @type {any[]} */
  const updates = [];
  const ctx = { status: (/** @type {any} */ p) => updates.push(p), activity: () => {}, text: () => {}, persona: { model: 'gemini-4-argon-medium' } };
  const mapper = createAgyMapper(ctx);
  for (const e of lines) mapper.push(e);
  const rings = updates.filter((x) => typeof x.ctx === 'number').map((x) => x.ctx);
  assert.ok(rings.length > 0, 'the steps reported their context');
  assert.equal(rings.at(-1), 2, 'the last step’s context, not the turn’s total');
});

/** A Claude Code turn’s mapper, with the ring readings it reported. @param {any} [state] @param {number} [contextWindow] */
function claudeTurn(state = {}, contextWindow = windowFor(undefined)) {
  const rings = [];
  const compactions = [];
  const ctx = {
    status: (s) => 'ctx' in s && rings.push(s.ctx),
    compaction: (c) => compactions.push(c),
    activity: () => {},
    text: () => {},
    persona: {},
    state,
  };
  return { rings, compactions, m: createStreamMapper(ctx, { contextWindow, now: () => 1000 }) };
}
const request = (input) => ({
  type: 'stream_event',
  event: { type: 'message_start', message: { id: `m${input}`, usage: { input_tokens: 10, cache_read_input_tokens: input - 10 } } },
});

test('a Claude child named by a short alias takes its window from the model its harness says it runs (#2582)', () => {
  // An agent may start a child on `opus` (server/child-model.mjs), a name of no known family, so its turn starts from
  // the 200,000-token guess; one long turn gives no result to correct it until it ends.
  const { rings, m } = claudeTurn({}, windowFor('opus'));
  m.push({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-opus-5-5' });
  for (const input of [191_000, 198_000, 328_000]) m.push(request(input));
  assert.deepEqual(rings.map(Math.round), [19, 20, 33], 'of 1,000,000, not stuck at 100%');
});

test('a request past the window Postbox has makes the ring unknown, never 100% (#2582)', () => {
  // The window a result reported for this model before wins over the family’s, and a request it took past that window
  // shows the window is wrong.
  const { rings, m } = claudeTurn({ contextWindows: { 'claude-model-x': 200_000 } }, 200_000);
  m.push({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-model-x' });
  for (const input of [198_000, 200_000, 328_000]) m.push(request(input));
  assert.deepEqual(rings, [99, 100, null]);
  // The same holds where a window is only assumed: agy’s, and a subagent’s.
  assert.equal(agyContextPercent({ input_tokens: 1_200_000, cache_read_tokens: 0 }, 1_000_000), null);
  const sub = {};
  moveSubagent(sub, { tokens: 328_000, window: 200_000 });
  assert.deepEqual([sub.tokens, sub.ctx], [328_000, null]);
});

test('an Antigravity step past its assumed window clears the ring rather than keep the last reading (#2582)', () => {
  /** @type {any[]} */
  const rings = [];
  const ctx = {
    status: (/** @type {any} */ s) => 'ctx' in s && rings.push(s.ctx),
    activity: () => {},
    text: () => {},
    persona: { model: 'gemini-4-argon-medium' },
  };
  const mapper = createAgyMapper(ctx);
  for (const input of [990_000, 1_200_000])
    mapper.push({ event: 'step_update', step_update: { step_type: 'agent_response', usage: { input_tokens: input, cache_read_tokens: 0 } } });
  assert.deepEqual(rings, [99, null], 'a step the model took past 1,000,000 shows that window is wrong');
});

test('a session saved with one window keeps it for that model on resume, and a model of no known family gets 200,000 (#2582)', () => {
  // A session saved before each model’s window was kept has only the one its last result reported.
  const saved = claudeTurn({ model: 'claude-opus-5-5', contextWindow: 200_000 }, 200_000);
  saved.m.push({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-opus-5-5' });
  saved.m.push(request(198_000));
  assert.deepEqual(saved.rings, [99]);
  // A model it switched to that no result has reported doesn’t take the last one’s window.
  const other = claudeTurn({ model: 'claude-opus-5-5', contextWindow: 1_000_000 }, 1_000_000);
  other.m.push({ type: 'system', subtype: 'init', session_id: 's1', model: 'mystery-model' });
  other.m.push(request(100_000));
  assert.deepEqual(other.rings, [50]);
});

test('a result’s window corrects the ring either way, to unknown when the last request was past it, and it recovers (#2582)', () => {
  const { rings, m } = claudeTurn({}, 1_000_000);
  m.push({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-opus-5-5' });
  m.push(request(198_000));
  m.push({ type: 'result', subtype: 'success', result: '', modelUsage: { 'claude-opus-5-5': { contextWindow: 150_000 } } });
  assert.equal(m.contextWindow, 150_000);
  m.push(request(100_000));
  assert.deepEqual(
    rings.map((r) => (r === null ? r : Math.round(r))),
    [20, null, 67],
  );
});

test('a recorded compaction’s ring is what it kept, of the window, sent whatever the last reading was (#2582)', () => {
  // tests/fixtures/claude-code/compact.jsonl, a /compact on claude-opus-5-5: 20,668 tokens before and 1,767 after.
  const { rings, compactions, m } = claudeTurn({}, windowFor('opus'));
  for (const line of readFileSync(new URL('./fixtures/claude-code/compact.jsonl', import.meta.url), 'utf8')
    .trim()
    .split('\n'))
    m.push(JSON.parse(line));
  assert.deepEqual(
    compactions.map((c) => [c.kept, c.total]),
    [[1_767, 20_668]],
  );
  assert.equal(rings.at(-1), (1_767 / 1_000_000) * 100, 'what it kept, of the model’s window');
  // The compaction set the ring from its counts, so the same reading again is sent, not taken as unchanged.
  const again = claudeTurn({}, 1_000_000);
  again.m.push(request(1_767));
  again.m.push({ type: 'system', subtype: 'compact_boundary', compact_metadata: { pre_tokens: 20_668, post_tokens: 1_767 } });
  assert.equal(again.rings.length, 2);
});

test('a share is of a window it fits: full at the window, unknown past it or without one', () => {
  assert.deepEqual([shareOf(200_000, 200_000), shareOf(200_001, 200_000), shareOf(0, 200_000)], [100, null, 0]);
  for (const [used, window] of [
    [1, 0],
    [-1, 200_000],
    [1, -1],
    [Number.NaN, 200_000],
    [1, Number.POSITIVE_INFINITY],
  ])
    assert.equal(shareOf(used, window), null, `${used} of ${window}`);
  assert.equal(codexContextPercent(500_000, 475_000), null, 'Codex’s reported window too');
  assert.equal(codexContextPercent(475_000, 475_000), 100);
  assert.equal(agyContextPercent({ input_tokens: 0, cache_read_tokens: 0 }, 1_000_000), null, 'a step with nothing counted says nothing');
});
