// #2890: a Codex or Antigravity turn reports its tokens to Work through ctx.usage, as a Claude Code turn does, read
// from the recorded streams in tests/fixtures/codex-app-server and tests/fixtures/antigravity-cli.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createAgyMapper } from '../server/adapters/antigravity-cli.mjs';
import { createCodexMapper } from '../server/adapters/codex.mjs';

const lines = (/** @type {string} */ path) =>
  readFileSync(new URL(`fixtures/${path}`, import.meta.url), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));

/** A context that keeps what each usage call reported, by its key. */
function ctxOf() {
  /** @type {Map<string, any>} */
  const usage = new Map();
  const ctx = {
    persona: { handle: 'gem', model: 'gemini-3.8-flash-high', permissionMode: 'auto', tools: [] },
    state: {},
    saveState: () => {},
    text: () => {},
    activity: () => {},
    status: () => {},
    reported: () => {},
    usage: (/** @type {any} */ u) => usage.set(u.key ?? 'run', u.tokens),
  };
  return { ctx, usage };
}

test('#2890 a Codex turn reports its tokens: its thread’s total less what came before the turn', () => {
  const { ctx, usage } = ctxOf();
  const m = createCodexMapper(ctx);
  for (const l of lines('codex-app-server/turn.jsonl').filter((x) => x.method)) m.push(l);
  // One request: 106,596 in, 103,680 of them from the cache, 492 out.
  assert.deepEqual([...usage.values()], [{ input: 2916, output: 492, cacheRead: 103680, cacheWrite: 0 }]);
});

test('#2890 a later Codex request adds to the turn, and a thread’s earlier turns don’t count', () => {
  const { ctx, usage } = ctxOf();
  const m = createCodexMapper(ctx);
  const req = (/** @type {number} */ total, /** @type {number} */ last) => ({
    method: 'thread/tokenUsage/updated',
    params: {
      tokenUsage: {
        total: { inputTokens: total, cachedInputTokens: total / 2, cacheWriteInputTokens: 0, outputTokens: total / 10 },
        last: { inputTokens: last, cachedInputTokens: last / 2, cacheWriteInputTokens: 0, outputTokens: last / 10 },
      },
    },
  });
  m.push({ method: 'turn/started', params: { turn: { id: 'turn-2' } } });
  m.push(req(5000, 1000)); // the thread had 4,000 before this turn
  m.push(req(8000, 3000));
  m.push(req(8000, 3000)); // the same reading again adds nothing
  assert.deepEqual([...usage.values()], [{ input: 2000, output: 400, cacheRead: 2000, cacheWrite: 0 }]);
});

test('#2890 an Antigravity turn reports its steps’ tokens as it goes, and its result adds nothing', () => {
  const { ctx, usage } = ctxOf();
  const m = createAgyMapper(ctx, { now: () => 1000 });
  const all = lines('antigravity-cli/ledger-edits.jsonl');
  const result = all.findIndex((e) => e.event === 'result');
  for (const e of all.slice(0, result)) m.push(e);
  assert.deepEqual([...usage.values()], [{ input: 58461, output: 717, cacheRead: 0, cacheWrite: 0 }], 'before the result');
  for (const e of all.slice(result)) m.push(e);
  assert.deepEqual([...usage.values()], [{ input: 58461, output: 717, cacheRead: 0, cacheWrite: 0 }]);
});

test('#2890 an Antigravity turn’s cached reads are counted apart from its input', () => {
  const { ctx, usage } = ctxOf();
  const m = createAgyMapper(ctx, { now: () => 1000 });
  for (const e of lines('antigravity-cli/subagent.jsonl')) m.push(e);
  assert.deepEqual([...usage.values()], [{ input: 44475, output: 2316, cacheRead: 45479, cacheWrite: 0 }]);
});

test('#2890 a resumed Codex thread says its total again before the turn: none of it is this turn’s', () => {
  const { ctx, usage } = ctxOf();
  const m = createCodexMapper(ctx);
  const all = lines('codex-app-server/compact-resume.jsonl').filter((x) => x.method);
  const started = all.findIndex((x) => x.method === 'turn/started');
  for (const l of all.slice(0, started)) m.push(l);
  assert.deepEqual([...usage.values()], [], 'nothing before the turn starts');
  for (const l of all.slice(started)) m.push(l);
  const [t] = usage.values();
  assert.equal(t.input + t.cacheRead, 60002 - 39965, 'its one request');
});

test('#2890 a later Antigravity turn doesn’t count the earlier ones its result’s usage includes', () => {
  const { ctx, usage } = ctxOf();
  const m = createAgyMapper(ctx, { now: () => 1000 });
  const step = { input_tokens: 2199, output_tokens: 281, thinking_tokens: 118, cache_read_tokens: 18934, total_tokens: 2480 };
  m.push({ event: 'init', init: { conversation_id: 'c1' } });
  m.push({
    event: 'step_update',
    step_update: { conversation_id: 'c1', step_index: 5, state: 'DONE', step_type: 'agent_response', text: 'Done.', usage: step },
  });
  const whole = { input_tokens: 22017, output_tokens: 981, thinking_tokens: 818, cache_read_tokens: 18934, total_tokens: 22998 };
  m.push({ event: 'result', result: { status: 'SUCCESS', response: 'Done.', usage: whole } });
  assert.deepEqual([...usage.values()], [{ input: 2199, output: 281, cacheRead: 18934, cacheWrite: 0 }]);
});
