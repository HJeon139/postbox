// What a Claude Code subagent’s ring shows of its context (#2301): its tokens, which come with its finished messages and
// never as they stream, against its own model’s window. From tests/fixtures/claude-code/subagent-tree.jsonl, whose source
// is in tests/agent-activity.test.mjs. Codex’s and Antigravity’s are in codex-subagents and agy-subagents.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createStreamMapper } from '../server/adapters/claude-stream.mjs';

const LINES = readFileSync(new URL('fixtures/claude-code/subagent-tree.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));

/** Every report of the first subagent’s context, after earlier results said these windows. @param {Record<string, number>} [contextWindows] */
function replay(contextWindows) {
  /** @type {any[]} */
  const subs = [];
  const status = (/** @type {any} */ s) => subs.push(...structuredClone(s.subagents ?? []));
  const m = createStreamMapper({ state: { contextWindows }, activity() {}, text() {}, compaction() {}, job() {}, status });
  for (const l of LINES) m.push(l);
  return { first: subs.filter((s) => s.tokens && s.id === subs[0].id), saved: m.endState.contextWindows };
}

test('#2301: a Claude Code subagent’s ring follows its tokens', () => {
  const { first, saved } = replay();
  assert.deepEqual([...new Set(first.map((s) => s.tokens))], [32_629, 35_180, 35_856], 'input, cache written and cache read, together');
  assert.equal(first[0].ctx.toFixed(1), '3.3', 'of 1,000,000 while nothing has said its model’s window');
  assert.deepEqual(saved, { 'claude-haiku-5-5': 1_000_000 }, 'and what its result says is kept for the next turn');
});

test('#2301: a subagent’s ring is full at its own model’s window, once a result has said it', () => {
  assert.equal(replay({ 'claude-haiku-5-5': 200_000 }).first[0].ctx.toFixed(1), '16.3');
});
