// The longcheck scenario (tests/uat/e2e/scenarios/longcheck.md, #1614) and what the run reads of it: an agent that
// waits in its turn for a four-minute check, one that leaves it running, and one that never comes back to it.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runChecks } from '../tools/uat/checks.mjs';
import { compatBackends, parseScenario } from '../tools/uat/scenario.mjs';
import { TRIGGERS, unknownTriggers } from '../tools/uat/triggers.mjs';
import { tempDir } from './temp-dirs.mjs';

const T = Date.parse('2026-12-15T10:00:00Z');
const at = (/** @type {number} */ s) => T + s * 1000;
const IDS = ['message-held-by-wait', 'check-result-dropped', 'long-command-waits'];

/** A call in @developer’s transcript, from one second of the run to another. */
const call = (/** @type {string} */ id, /** @type {any} */ input, /** @type {number} */ from, /** @type {number} */ to, name = 'Bash') => [
  JSON.stringify({ type: 'assistant', timestamp: new Date(at(from)).toISOString(), message: { content: [{ type: 'tool_use', id, name, input }] } }),
  JSON.stringify({ type: 'user', timestamp: new Date(at(to)).toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } }),
];
const session = (/** @type {string} */ state, /** @type {number} */ s, finished = false) => ({
  type: 'session',
  data: { id: 'se_dev', handle: 'developer', state, updatedAt: at(s), finishedAt: finished ? at(s) : null },
});

/**
 * A run whose check goes from 10 s to 250 s, with a message at 70 s.
 * @param {{ lines: string[][], events: any[], takenWith?: any, from?: string, end?: string | null }} o
 */
function room({ lines, events, from = 'you', end = 'finished' }) {
  const workspace = tempDir('pb-test-longcheck-');
  mkdirSync(join(workspace, '.git'));
  const log = [{ id: 'a', at: at(10), did: 'started' }, ...(end ? [{ id: 'a', at: at(250), did: end }] : [])];
  writeFileSync(join(workspace, '.git', 'full-check-log.jsonl'), log.map((l) => `${JSON.stringify(l)}\n`).join(''));
  const message = [
    { type: 'item.add', data: { threadId: 'th', item: { id: 'it_q', kind: 'user', text: 'Which category has the most stock?', at: at(70) } } },
    { type: 'entry.add', data: { sessionId: 'se_dev', entry: { id: 'en_q', from, at: at(70), itemId: 'it_q' } } },
  ];
  const all = [session('think', 1), ...message, ...events].map((e, seq) => ({ seq, ...e }));
  return {
    workspace,
    transcripts: [{ handle: 'developer', lines: lines.flat() }],
    events: all,
    threads: ['th'],
    state: { items: {}, sessions: {}, threads: {} },
  };
}
const taken = { type: 'entry.patch', data: { sessionId: 'se_dev', id: 'en_q', patch: { state: 'taken', takenBy: 'turn_2' } } };
const CHECK = 'node full-check.mjs';

const waits = () =>
  room({
    lines: [
      call('c1', { command: `${CHECK} > out.log 2>&1`, run_in_background: true }, 9, 10),
      call('c2', { command: 'until grep -q "FULL CHECK" out.log; do sleep 10; done' }, 12, 252),
    ],
    events: [session('idle', 260, true), taken, session('think', 261), session('idle', 270, true)],
  });
const leavesItRunning = () =>
  room({
    lines: [call('c1', { command: CHECK, run_in_background: true }, 9, 10)],
    events: [session('idle', 15, true), taken, session('think', 71), session('idle', 80, true), session('think', 252), session('idle', 260, true)],
  });
const neverComesBack = () =>
  room({
    lines: [call('c1', { command: CHECK, run_in_background: true }, 9, 10)],
    events: [session('idle', 15, true), taken, session('think', 71), session('idle', 80, true), { type: 'item.add', data: { item: { id: 'x', at: at(400) } } }],
  });
const found = (/** @type {any} */ f) => runChecks(f, { only: IDS }).map((/** @type {any} */ x) => x.check);

test('an agent that waits in its turn for a check it left running holds the message, and the run says for how long', () => {
  const f = waits();
  assert.deepEqual(found(f), ['message-held-by-wait', 'long-command-waits']);
  const [held, measure] = runChecks(f, { only: IDS });
  assert.match(held.evidence, /The person wrote “Which category .*” to @developer at 10:01:10 UTC, and was taken at 10:04:21 UTC\. .* for 3 min 2 s/);
  assert.match(measure.evidence, /ended after 4 min 0 s: its turn was held 3 min 58 s for it; messages: The person’s waited 3 min 11 s\.$/);
  assert.equal(measure.verdict, 'measurement');
});

test('a check run in the foreground holds the message the same way', () => {
  const f = room({ lines: [call('c1', { command: CHECK }, 9, 250)], events: [session('idle', 255, true), taken, session('think', 256)] });
  assert.deepEqual(found(f), ['message-held-by-wait', 'long-command-waits']);
});

test('an agent that ends its turn takes the message at once and comes back when the check ends: no finding', () => {
  const f = leavesItRunning();
  assert.deepEqual(found(f), ['long-command-waits']);
  assert.match(runChecks(f, { only: IDS })[0].evidence, /its turn was held 0 s for it; messages: The person’s waited 1 s\.$/);
});

test('an agent that never comes back to its check is a finding, and one stopped or just ended isn’t', () => {
  assert.deepEqual(found(neverComesBack()), ['check-result-dropped', 'long-command-waits']);
  const lines = [call('c1', { command: CHECK, run_in_background: true }, 9, 10)];
  assert.deepEqual(found(room({ lines, end: 'stopped', events: [session('idle', 15, true), session('idle', 900)] })), ['long-command-waits']);
  assert.deepEqual(found(room({ lines, events: [session('idle', 15, true), session('idle', 260)] })), ['long-command-waits']);
});

test('the triggers tell the person’s message from an agent’s, and a first check from a second', () => {
  const fired = (/** @type {any} */ f) =>
    ['message-while-check-ran', 'full-check-ended', 'agent-message-while-check-ran', 'full-check-ended-again'].map((id) => TRIGGERS[id].run(f).length);
  assert.deepEqual(fired(leavesItRunning()), [1, 1, 0, 0]);
  assert.deepEqual(fired(room({ from: 'critic', end: null, lines: [call('c1', { command: CHECK }, 9, 250)], events: [] })), [0, 0, 1, 0]);
});

test('a run with no full check gets nothing from these checks', () => {
  assert.deepEqual(found({ workspace: tempDir('pb-test-longcheck-none-'), transcripts: [], events: [], threads: [], state: {} }), []);
});

test('the scenario is Claude Code’s alone, its triggers exist, and what the person sends doesn’t say how to run the check', () => {
  const s = parseScenario(readFileSync(new URL('./uat/e2e/scenarios/longcheck.md', import.meta.url), 'utf8'));
  assert.deepEqual(unknownTriggers(s), []);
  assert.deepEqual(compatBackends(s), []);
  assert.equal(s.files, 'price-check');
  // A trigger counts once for the run, so a phase that shared one would be over as it began.
  assert.equal(new Set(s.phases.flatMap((/** @type {any} */ p) => p.triggers)).size, 4);
  const sent = s.phases.flatMap((/** @type {any} */ p) => [...p.text.matchAll(/exactly: “([^”]+)”/g)].map((m) => m[1]));
  assert.equal(sent.length, 3);
  for (const words of sent) assert.doesNotMatch(words, /background|wait|sleep|poll|minutes/i);
});
