// A Codex agent’s subagents (#2301), from a turn recorded with two at once (tests/fixtures/codex-app-server/subagent.jsonl,
// its README says how): they share the agent’s stream, so each end, word and step must be read as its own.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CodexAdapter, createCodexMapper, createCodexRebuild } from '../server/adapters/codex.mjs';
import { codexTurnMapper } from '../server/adapters/codex-browser-guide.mjs';
import { CODEX_ROOT, fakeAppServer } from './codex-fixture.mjs';

const LINES = readFileSync(new URL('fixtures/codex-app-server/subagent.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));
const AGENT = LINES[0].params.threadId;

function replay(lines = LINES) {
  const got = {
    text: '',
    steps: new Map(),
    subagents: /** @type {any[][]} */ ([]),
    ctx: /** @type {any[]} */ ([]),
    checkpoints: /** @type {any[]} */ ([]),
    ends: 0,
  };
  const mapper = createCodexMapper({
    persona: {},
    state: { codexThreadId: AGENT },
    text: (/** @type {string} */ d) => (got.text += d),
    activity: (/** @type {any} */ a) => got.steps.set(a.id, { ...got.steps.get(a.id), ...a }),
    status: (/** @type {any} */ s) => {
      if (s.subagents) got.subagents.push(structuredClone(s.subagents));
      if (s.ctx !== undefined) got.ctx.push(s.ctx);
    },
    checkpoint: (/** @type {any} */ c) => got.checkpoints.push(c),
  });
  lines.forEach((l, i) => {
    if (!mapper.push(l)?.completed) return;
    got.ends += 1;
    assert.equal(i, lines.length - 1, 'the turn goes on until the agent’s own end');
  });
  return got;
}

test('#2301: a Codex subagent’s end doesn’t end its agent’s turn, and its words aren’t the reply', () => {
  const got = replay();
  assert.equal(got.ends, 1);
  assert.equal(got.text, '`a.txt` has 7 lines, `b.txt` has 8, and `c.txt` has 9. The count was written to `c-count.txt`.');
  assert.deepEqual(
    got.checkpoints.map((c) => c.turnId),
    [LINES.at(-1).params.turn.id],
    'a fork starts from the agent’s turn',
  );
});

test('#2301: each Codex subagent shows its own steps, and its tokens against the window Codex names', () => {
  const got = replay();
  const steps = [...got.steps.values()];
  const started = steps.filter((s) => s.kind === 'agent');
  assert.deepEqual(
    started.map((s) => [s.label, s.state]),
    [
      ['Subagent: count ab', 'done'],
      ['Subagent: count c', 'done'],
    ],
  );
  const ran = steps.filter((s) => s.label.startsWith('Ran '));
  assert.deepEqual(
    ran.map((s) => [s.who, s.parent]),
    [
      ['count ab', started[0].id],
      ['count c', started[1].id],
      ['count c', started[1].id],
    ],
  );
  assert.ok(
    got.subagents.some((l) => l.length === 2),
    'both work at once',
  );
  const ab = got.subagents.flat().findLast((s) => s.name === 'count ab' && s.tokens);
  assert.equal(ab.tokens, 30_383);
  assert.equal(Math.round(ab.ctx), 12, 'of the 258,400 Codex says the window is');
  assert.deepEqual(got.subagents.at(-1), [], 'none is left at the end');
  assert.ok(Math.max(...got.ctx) < 12, 'the agent’s own context is its own');
});

test('#2301: a Codex subagent that failed says so, and one no item announced is still not the agent', () => {
  const end = LINES.findIndex((l) => l.method === 'turn/completed');
  const failed = structuredClone(LINES);
  Object.assign(failed[end].params.turn, { status: 'failed', error: { message: 'Out of room.' } });
  assert.deepEqual(
    [...replay(failed).steps.values()].filter((s) => s.kind === 'agent').map((s) => s.state),
    ['failed', 'done'],
  );
  const quiet = LINES.filter((l) => l.params.item?.type !== 'subAgentActivity');
  assert.equal(replay(quiet).text, replay().text);
});

test('#2301: a Codex turn picked up after a restart is the agent’s, whatever its subagents did', () => {
  const r = createCodexRebuild();
  for (const l of LINES.slice(0, -1)) r.out(l);
  assert.equal(r.turnId, LINES[0].params.turn.id);
  assert.equal(r.threadId, AGENT);
  assert.equal(r.completed, false);
  r.out(LINES.at(-1));
  assert.equal(r.completed, true);
});

test('#2301: a subagent’s compaction leaves its agent’s guide as it was', async () => {
  /** @type {any[]} */
  const saved = [];
  const ctx = { persona: {}, state: {}, text() {}, activity() {}, status() {}, compaction() {}, saveState: (/** @type {any} */ s) => saved.push(s) };
  const mapper = codexTurnMapper(ctx, /** @type {any} */ ({ on() {}, close() {} }));
  const child = LINES.filter((l) => l.method === 'turn/started')[1];
  for (const l of LINES.slice(0, LINES.indexOf(child) + 1)) mapper.push(l);
  mapper.push({ method: 'item/completed', params: { threadId: child.params.threadId, item: { id: 'c1', type: 'contextCompaction' } } });
  await mapper.close();
  assert.deepEqual(saved, []);
});

test('#2301: Stop interrupts the agent’s own Codex turn while a subagent works', async () => {
  /** @type {any[]} */
  const seen = [];
  const child = fakeAppServer(seen, { hold: true });
  const abort = new AbortController();
  const ctx = {
    persona: { handle: 'critic', model: 'gpt-6-luna' },
    project: { folder: `${CODEX_ROOT}/project` },
    handles: ['critic'],
    state: {},
    signal: abort.signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=s3&turn=t1',
    text() {},
    activity() {},
    status() {},
    saveState() {},
    checkpoint() {},
    pathOf: () => null,
  };
  const turn = new CodexAdapter({ workRoot: CODEX_ROOT, spawnImpl: () => child }).deliver({}, { kind: 'user', text: 'Work for a while.' }, ctx);
  while (!seen.some((x) => x.method === 'turn/start')) await new Promise((r) => setImmediate(r));
  child.stdout.write(`${JSON.stringify(LINES.filter((l) => l.method === 'turn/started')[1])}\n`);
  await new Promise((r) => setTimeout(r, 10));
  abort.abort();
  await turn;
  assert.equal(seen.find((x) => x.method === 'turn/interrupt').params.turnId, 'turn_fake');
});
