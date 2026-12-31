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
  m.push(req(5000, 1000)); // the thread had 4,000 before this turn
  m.push(req(8000, 3000));
  m.push(req(8000, 3000)); // the same reading again adds nothing
  assert.deepEqual([...usage.values()], [{ input: 2000, output: 400, cacheRead: 2000, cacheWrite: 0 }]);
});

test('#2890 an Antigravity turn reports its steps’ tokens as it goes, then its result’s total', () => {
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
