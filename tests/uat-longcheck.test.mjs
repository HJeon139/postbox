// The longcheck scenario (tests/uat/e2e/scenarios/longcheck.md, #1614) and what the run reads of it: an agent that
// waits in its turn for a four-minute check, one that leaves it running, and one that never comes back to it.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { dropUnverified, runChecks } from '../tools/uat/checks.mjs';
import { keepTranscripts, savedTranscripts } from '../tools/uat/run-files.mjs';
import { compatBackends, parseScenario } from '../tools/uat/scenario.mjs';
import { sendStep } from '../tools/uat/send-step.mjs';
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

test('a room that goes quiet once its check is dropped is judged by when the runner last read it, not by a later event', () => {
  const f = room({ lines: [call('c1', { command: CHECK, run_in_background: true }, 9, 10)], events: [session('idle', 15, true)] });
  assert.deepEqual(found({ ...f, until: at(300) }), ['long-command-waits'], 'under two minutes after its end');
  assert.deepEqual(found({ ...f, until: at(900) }), ['check-result-dropped', 'long-command-waits']);
});

test('two calls that wait at once hold the turn once', () => {
  const lines = [call('c1', { command: CHECK }, 10, 250), call('c2', { command: 'sleep 200; cat out.log' }, 10, 210)];
  // A line with no time, which Claude Code writes too, can’t be placed, and doesn’t spoil the total.
  lines.push([JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'c3', name: 'Bash', input: { command: 'sleep 1' } }] } })]);
  const f = room({ lines, events: [session('idle', 255, true), taken, session('think', 256)] });
  assert.match(runChecks(f, { only: ['long-command-waits'] })[0].evidence, /its turn was held 4 min 0 s for it/);
});

test('a recheck reads the same from the transcripts the run folder kept, which leave out what the agent wrote', () => {
  const f = waits();
  f.transcripts[0].lines.push(
    JSON.stringify({
      type: 'assistant',
      timestamp: new Date(at(5)).toISOString(),
      message: {
        content: [
          { type: 'text', text: 'my reply' },
          { type: 'tool_use', id: 'w1', name: 'Write', input: { content: 'my file' } },
        ],
      },
    }),
  );
  const dir = tempDir('pb-test-longcheck-kept-');
  keepTranscripts(dir, f.transcripts);
  const kept = savedTranscripts(dir) ?? [];
  assert.doesNotMatch(JSON.stringify(kept), /my reply|my file/);
  assert.deepEqual(runChecks({ ...f, transcripts: kept }, { only: IDS }), runChecks(f, { only: IDS }));
});

test('send’s second message goes out its seconds after the first, and one that’s wrong stops the first', async () => {
  /** @type {any[]} */
  const did = [];
  const d = { send: async (/** @type {string} */ text) => void did.push(text) };
  const o = { state: {}, mainThread: 'th', pause: async (/** @type {number} */ ms) => void did.push(ms) };
  const said = await sendStep(d, { text: 'Run it.', second: { after: 60, text: 'Another thing?' } }, o);
  assert.deepEqual(did, ['Run it.', 60_000, 'Another thing?']);
  assert.match(said ?? '', /Sent the second message 60 s after the first/);
  for (const second of [{ text: 'x' }, { after: 900, text: 'x' }, { after: 60, text: ' ' }])
    await assert.rejects(sendStep(d, { text: 'No', second }, o), /second message/);
  assert.equal(did.length, 3, 'nothing more was sent');
  assert.equal(await sendStep(d, { text: 'Alone.' }, o), null);
});

test('an agent next in a turn long after its check ended is a finding that says when', () => {
  const lines = [call('c1', { command: CHECK, run_in_background: true }, 9, 10)];
  const f = room({ lines, events: [session('idle', 15, true), session('think', 600)] });
  const [dropped] = runChecks(f, { only: ['check-result-dropped'] });
  assert.match(dropped.evidence, /ended at 10:04:10 UTC, and @developer was next in a turn at 10:10:00 UTC/);
});

test('a wait on the task’s output holds the turn unless it doesn’t block, and a sleep left in the background doesn’t', () => {
  const held = (/** @type {string[]} */ wait) =>
    /held (.+?) for it/.exec(
      runChecks(room({ lines: [call('c1', { command: CHECK, run_in_background: true }, 9, 10), wait], events: [] }), { only: ['long-command-waits'] })[0]
        .evidence,
    )?.[1];
  assert.equal(held(call('c2', { task_id: 'b1' }, 20, 140, 'TaskOutput')), '2 min 0 s');
  assert.equal(held(call('c2', { task_id: 'b1', block: false }, 20, 140, 'TaskOutput')), '0 s');
  assert.equal(held(call('c2', { command: 'sleep 100', run_in_background: true }, 20, 140)), '0 s');
});

test('a check is its own agent’s: not one that read the script, or ran it long before', () => {
  const f = room({ lines: [call('c1', { command: CHECK, run_in_background: true }, 5, 6)], events: [] });
  const critic = { handle: 'critic', lines: call('k1', { command: 'cat full-check.mjs' }, 9, 10) };
  assert.match(runChecks({ ...f, transcripts: [...f.transcripts, critic] }, { only: IDS })[0].evidence, /^@developer’s check/);
  assert.deepEqual(found({ ...f, transcripts: [{ handle: 'critic', lines: call('k1', { command: CHECK }, -100, -99) }] }), []);
});

test('only messages to the check’s agent, sent while it ran, count', () => {
  const entry = (/** @type {string} */ id, /** @type {string} */ sessionId, /** @type {number} */ s) => ({
    type: 'entry.add',
    data: { sessionId, entry: { id, from: 'you', at: at(s), itemId: 'it_q' } },
  });
  const critic = { type: 'session', data: { id: 'se_critic', handle: 'critic', state: 'idle', updatedAt: at(1), finishedAt: null } };
  const events = [critic, entry('en_before', 'se_dev', 5), entry('en_after', 'se_dev', 255), entry('en_critic', 'se_critic', 80)];
  const f = room({ lines: [call('c1', { command: CHECK, run_in_background: true }, 9, 10)], events });
  assert.equal(TRIGGERS['message-while-check-ran'].run(f).length, 1);
});

// Only Claude Code leaves a transcript, so any other harness’s command is read from Postbox’s own record of it.
test('a check on another harness is its agent’s, and its turn is held while it’s in one', () => {
  const ran = { type: 'work.add', data: { entry: { kind: 'command', handle: 'developer', command: CHECK, startedAt: at(9) } } };
  const f = room({ lines: [], events: [ran, session('idle', 255, true), taken, session('think', 256)] });
  assert.deepEqual(found({ ...f, transcripts: [] }), ['message-held-by-wait', 'long-command-waits']);
  assert.match(
    runChecks({ ...f, transcripts: [] }, { only: ['long-command-waits'] })[0].evidence,
    /^@developer’s check from .* its turn was held 4 min 0 s for it/,
  );
  assert.equal(TRIGGERS['message-while-check-ran'].recorded({ ...f, transcripts: [] }), true);
});

test('a check its temporary agent ran is the agent’s own, which stayed free, and that one’s messages aren’t a teammate’s', () => {
  const ran = { type: 'work.add', data: { entry: { kind: 'command', handle: 'brisk-otter', command: CHECK, startedAt: at(9) } } };
  const line = {
    type: 'item.add',
    data: { threadId: 'th', item: { id: 'it_c', kind: 'system', variant: 'child', by: 'developer', handle: 'brisk-otter', at: at(5) } },
  };
  const asks = { type: 'entry.add', data: { sessionId: 'se_dev', entry: { id: 'en_c', from: 'brisk-otter', at: at(90), itemId: 'it_q' } } };
  const events = [
    line,
    ran,
    session('idle', 15, true),
    taken,
    session('think', 71),
    session('idle', 80, true),
    asks,
    session('think', 252),
    session('idle', 260, true),
  ];
  const f = { ...room({ lines: [], events }), transcripts: [] };
  assert.deepEqual(found(f), ['long-command-waits']);
  assert.match(
    runChecks(f, { only: IDS })[0].evidence,
    /^@developer’s check, which its temporary agent brisk-otter ran, from .* held 14 s for it; messages: The person’s waited 1 s\.$/,
  );
  assert.equal(TRIGGERS['agent-message-while-check-ran'].run(f).length, 0);
});

test('a check that was stopped didn’t run to its end', () => {
  const f = room({ end: 'stopped', lines: [call('c1', { command: CHECK, run_in_background: true }, 9, 10)], events: [] });
  assert.deepEqual(TRIGGERS['full-check-ended'].run(f), []);
});

test('the run’s last pass decides these checks, since each reads a check that may still have been running', () => {
  const findings = new Map(IDS.map((check) => [check, { source: 'check', check }]));
  dropUnverified(findings);
  assert.equal(findings.size, 0);
});

test('a run with no full check gets nothing from these checks', () => {
  assert.deepEqual(found({ workspace: tempDir('pb-test-longcheck-none-'), transcripts: [], events: [], threads: [], state: {} }), []);
});

test('the scenario is Claude Code’s unless a run says otherwise, its triggers exist, and what the person sends doesn’t say how to run the check', () => {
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
