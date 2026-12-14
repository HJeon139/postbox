// A run’s cost counts each agent turn and tester step once (tools/uat/cost.mjs). A result’s total_cost_usd is its Claude
// Code session’s running total, and agents and the tester resume their session every turn, so adding the totals
// counted every earlier turn again. The fixture is the longresearch run of 24 October’s recorded streams, cut to their
// init and result events (tests/fixtures/uat/longresearch-results.json): its two sessions ended at $1.37 and $0.57, and
// their totals added up to $17.64.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { codexTokens, uncosted } from '../tools/uat/cost.mjs';
import { savedTester } from '../tools/uat/recheck.mjs';
import { writeReport } from '../tools/uat/report.mjs';
import { reportFacts, runRecord } from '../tools/uat/runs.mjs';
import { summarize, tokensPerStep } from '../tools/uat/stats.mjs';
import { createTester } from '../tools/uat/tester.mjs';

const fixture = JSON.parse(readFileSync(new URL('fixtures/uat/longresearch-results.json', import.meta.url), 'utf8'));
const streams = fixture.streams;
const lastOf = (handle) =>
  streams
    .filter((s) => s.handle === handle)
    .at(-1)
    .events.find((e) => e.type === 'result').total_cost_usd;
const spent = lastOf('researcher') + lastOf('critic');
const round = (n) => Math.round(n * 100) / 100;

test('run.json counts each agent session’s spend once, not every running total', () => {
  const summed = streams.flatMap((s) => s.events).reduce((a, e) => a + (e.total_cost_usd ?? 0), 0);
  assert.equal(round(summed), 17.64, 'what adding the totals said');
  const r = runRecord({
    root: '/repo',
    dir: '/runs/2026-10-24T21-54-03-longresearch',
    scenario: { title: 'Long research', phases: [] },
    name: 'longresearch',
    opt: {},
    started: 0,
    steps: 12,
    cap: 15,
    tester: { spent: 0.3 },
    facts: { streams },
    coverage: [],
    now: 0,
    git: () => null,
  });
  assert.equal(r.cost.agents, round(spent));
  assert.equal(r.cost.agents, 1.94);
});

test('a run’s record names the harnesses whose cost isn’t in the agents’ dollars', () => {
  const r = runRecord({
    root: '/repo',
    dir: '/runs/2026-10-24T21-54-03-longresearch',
    scenario: { title: 'Long research', phases: [] },
    name: 'longresearch',
    opt: {},
    started: 0,
    steps: 12,
    cap: 15,
    tester: { spent: 0.3 },
    facts: { streams, codexStreams, agyStreams: [{ handle: 'developer', events: [] }] },
    coverage: [],
    now: 0,
    git: () => null,
  });
  assert.equal(r.cost.agents, round(spent));
  assert.deepEqual(r.cost, { agents: 1.94, tester: r.cost.tester, kiroCredits: null, noCostFrom: ['Codex', 'Antigravity'] });
  // What the report’s usage line gives, beside the dollars: the fixture’s Claude Code results have no token counts.
  assert.deepEqual(r.tokens, { agents: 1_015, tester: null });
});

/** A Claude Code turn’s stream, ending in a result with its own token counts, as a resumed session’s each have. */
const claudeTurn = (handle, [input, output, read, wrote]) => ({
  handle,
  events: [
    { type: 'assistant' },
    {
      type: 'result',
      session_id: 's1',
      usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: wrote },
    },
  ],
});
const claudeTurns = [claudeTurn('researcher', [8, 4_557, 172_747, 22_366]), claudeTurn('researcher', [6, 3_569, 168_189, 7_399])];
const agyStreams = [{ handle: 'developer', events: [{ event: 'step_update', step_update: { step_type: 'agent_response', usage: { total_tokens: 83_713 } } }] }];
const kiroStreams = [
  {
    handle: 'critic',
    events: [{ data: { update: { _meta: { kiro: { kind: 'turn_completion', promptTurnSummaries: [{ unit: 'credit', usage: 0.15 }] } } } } }],
  },
];

/** The usage line a run’s report gives. */
async function usageOf(t, facts, tester) {
  const dir = mkdtempSync(join(tmpdir(), 'uat-cost-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const quiet = t.mock.method(console, 'log', () => {});
  const all = { streams: [], kiroStreams: [], agyStreams: [], state: null, probes: {}, samples: [], ...facts };
  await writeReport({ dir, scenario: { title: 'Usage' }, issues: [], findings: [], timeline: [], started: 0, tester, facts: all, logLines: [] });
  quiet.mock.restore();
  const saved = JSON.parse(readFileSync(join(dir, 'findings.json'), 'utf8'));
  assert.deepEqual(savedTester(saved), { tokens: null, ...tester }, 'a recheck reads them back');
  return /Usage: .*/.exec(readFileSync(join(dir, 'report.md'), 'utf8'))?.[0];
}

test('the report’s usage line gives tokens, each turn’s own added up, and no dollars', async (t) => {
  assert.equal(await usageOf(t, { streams: claudeTurns }, { spent: 0.3, tokens: 84_200 }), 'Usage: agents 379 k tokens, tester 84 k tokens.');
});

test('with other harnesses, the line adds their tokens and says each one’s, and Kiro’s credits beside them', async (t) => {
  assert.equal(
    await usageOf(t, { streams: claudeTurns, codexStreams, agyStreams, kiroStreams }, { spent: 0.3, tokens: 1_240_000 }),
    'Usage: agents 464 k tokens (Claude Code 379 k, Codex 1 k, Antigravity 84 k) and 0.15 Kiro credits, tester 1.2 M tokens.',
  );
  assert.equal(await usageOf(t, { kiroStreams }, { spent: 0.3, tokens: 900 }), 'Usage: agents 0.15 Kiro credits, tester 900 tokens.');
});

test('a run whose turns reported no tokens says so, rather than 0', async (t) => {
  assert.equal(await usageOf(t, { streams }, { spent: 0.3 }), 'Usage: agents no tokens recorded, tester no tokens recorded.');
});

const usage = (thread, input, output) => ({
  method: 'thread/tokenUsage/updated',
  params: { threadId: thread, tokenUsage: { total: { inputTokens: input, outputTokens: output } } },
});
const codexStreams = [
  { handle: 'critic', events: [usage('t1', 100, 10), usage('t1', 400, 30)] },
  { handle: 'critic', events: [usage('t1', 900, 60), usage('t2', 50, 5)] },
];

test('Codex’s tokens are each thread’s last total, added up: a thread’s count runs on from turn to turn', () => {
  assert.equal(codexTokens(codexStreams), 960 + 55);
  assert.equal(codexTokens([]), 0);
  // The streams come in the order their files are read, which isn’t the order the turns ran: a thread’s total only
  // grows, so its largest is its last, whichever turn is read first.
  assert.equal(codexTokens([...codexStreams].reverse()), 960 + 55);
});

test('the harnesses a run used that report no cost are named, and a run on Claude Code alone names none', () => {
  assert.deepEqual(uncosted({ codexStreams, kiroStreams: [], agyStreams: [{ handle: 'developer', events: [] }] }), ['Codex', 'Antigravity']);
  assert.deepEqual(uncosted({ streams, kiroStreams: [], agyStreams: [] }), []);
});

test('a report’s length and cost are read back whatever its usage line holds', () => {
  const run = 'Run on 2026-11-16 01:03, 6 min, 14 steps.';
  const read = (/** @type {string} */ usageLine) => {
    const f = reportFacts(`${run} ${usageLine}`);
    return [f.steps, f.agentsUsd, f.kiroCredits, f.testerUsd];
  };
  // As the report wrote it before: with Antigravity’s tokens it wasn’t read back at all.
  assert.deepEqual(read('Usage: agents $0.01 and 0.15 Kiro credits and 83,713 Antigravity tokens, tester $0.16.'), [14, 0.01, 0.15, 0.16]);
  assert.deepEqual(
    read(
      'Usage: agents $0.01 on Claude Code alone (Codex, Kiro and Antigravity report no cost: 1,015 Codex tokens, 0.15 Kiro credits, 83,713 Antigravity tokens), tester $0.16.',
    ),
    [14, 0.01, 0.15, 0.16],
  );
  // As a report read while the Agent SDK’s dollars counted too (#1674): still read back.
  assert.deepEqual(
    read('Usage: agents $1.31 on Claude Code and the Agent SDK alone (Kiro reports no cost: 4.70 Kiro credits), tester $0.17.'),
    [14, 1.31, 4.7, 0.17],
  );
  assert.deepEqual(read('Usage: agents $28.59, tester $1.50.'), [14, 28.59, null, 1.5]);
  // In tokens, as now: its steps still read, and no dollars.
  assert.deepEqual(read('Usage: agents 379 k tokens, tester 84 k tokens.'), [14, null, null, null]);
});

test('tokens per step are the agents’ and the tester’s over a run’s steps, of the runs that recorded them', () => {
  const runs = [
    { run: 'a', steps: 10, tokens: { agents: 900_000, tester: 100_000 } },
    { run: 'b', steps: 5, tokens: { agents: 6_000_000, tester: null } },
    { run: 'c', steps: 4, tokens: { agents: 1_600_000, tester: 0 } },
    { run: 'before', steps: 4, tokens: null },
  ];
  assert.deepEqual(tokensPerStep(runs), { runs: 3, median: 400_000, min: { run: 'a', tokens: 100_000 }, max: { run: 'b', tokens: 1_200_000 } });
  assert.match(
    summarize(
      'Used',
      runs.map((r) => ({ ...r, findings: [] })),
    ).join('\n'),
    /Tokens per step \(agents and tester\): median 400 k, from 100 k \(a\) to 1\.2 M \(b\), over 3 runs\./,
  );
  assert.equal(tokensPerStep([runs[3]]), null);
});

/** A fake claude CLI for the tester: each step answers with the session’s running total, as a resumed session does. */
function fakeClaude(totals) {
  const calls = [];
  const run = (_bin, args) => {
    calls.push(args);
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    const total = totals[calls.length - 1];
    child.stdin = {
      end: () =>
        setImmediate(() => {
          const answer = { assessment: 'ok', findings: [], action: { type: 'wait', seconds: 5 } };
          child.stdout.emit(
            'data',
            JSON.stringify({
              type: 'result',
              is_error: false,
              session_id: 'tester-session',
              total_cost_usd: total,
              usage: { input_tokens: 10, output_tokens: 200 },
              structured_output: answer,
            }),
          );
          child.emit('close', 0);
        }),
    };
    return child;
  };
  return { run, calls };
}

test('the tester’s spend is its session’s running total, and its next step’s cap is what’s left of its budget', async (t) => {
  // Its sign-in comes from no settings at all: the test never reads the person’s.
  const home = mkdtempSync(join(tmpdir(), 'uat-cost-home-'));
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  t.after(() => {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
    rmSync(home, { recursive: true, force: true });
  });
  const claude = fakeClaude([0.05, 0.11, 0.18]);
  const tester = createTester({ cwd: home, model: 'claude-sonnet-5-5', budgetUsd: 1, log: () => {}, run: claude.run });
  for (let i = 0; i < 3; i++) await tester.step('Step', 'System');
  assert.equal(tester.spent, 0.18, 'not 0.05 + 0.11 + 0.18');
  assert.equal(tester.tokens, 630, 'each step’s own, added up');
  const cap = (args) => Number(args[args.indexOf('--max-budget-usd') + 1]);
  assert.deepEqual(claude.calls.map(cap), [1, 0.95, 0.89]);
});
