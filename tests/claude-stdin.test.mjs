// #1975, its reference design’s slice 1: Claude Code’s stdin held open. The turn’s message goes in as one stream-json
// user message, and stdin closes at the CLI’s first result with no /loop wakeup pending (server/adapters/claude-stdin.mjs).
// On a host, the message still goes in as a file.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { holdStdin, userLine } from '../server/adapters/claude-stdin.mjs';
import { forbidden, remoteCtx, starts } from './claude-code-remote-fixture.mjs';
import { createFakeDaemon, fixtureLines } from './fake-daemon.mjs';
import { tempDir } from './temp-dirs.mjs';

// Streams recorded from real Claude Code turns (tests/fixtures/claude-code/, claude 2.1.296), with local paths removed.
const fixture = (/** @type {string} */ name) =>
  readFileSync(new URL(`fixtures/claude-code/${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

const tick = () => new Promise((r) => setImmediate(r));

/** A turn context with what these tests need. */
function fakeCtx() {
  const abort = new AbortController();
  return {
    abort,
    signal: abort.signal,
    mcpUrl: 'http://127.0.0.1:4280/mcp?session=se_1',
    persona: { handle: 'coder', model: 'claude-opus-5-5', permissionMode: 'ask', folder: tempDir('pb-stdin-coder-'), description: '', instructions: '' },
    project: null,
    handles: ['coder'],
    state: {},
    saveState: () => {},
    pathOf: () => null,
    text: () => {},
    activity: () => {},
    status: () => {},
    compaction: () => {},
    denied: () => {},
  };
}

/**
 * A spawn that plays a recorded stream one line at a time once anything arrives on stdin, as the CLI starts on its
 * first message, and exits only once its stream is played and its stdin is closed, as the CLI does. Keeps what stdin
 * got, and how many lines had been played when stdin closed.
 * @param {any[]} lines
 */
function lineSpawn(lines) {
  const run = { args: /** @type {string[]} */ ([]), stdin: '', closedAfter: -1 };
  const spawnImpl = (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
    run.args = args;
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 1 });
    let played = 0;
    let started = false;
    let closed = false;
    const exitIfDone = () => {
      if (closed && played === lines.length) setImmediate(() => child.emit('close', 0));
    };
    const play = async () => {
      if (started) return;
      started = true;
      for (const l of lines) {
        child.stdout.write(`${JSON.stringify(l)}\n`);
        played++;
        await tick();
        await tick();
      }
      child.stdout.end();
      exitIfDone();
    };
    child.stdin.on('data', (d) => {
      run.stdin += d;
      void play();
    });
    child.stdin.on('finish', () => {
      closed = true;
      run.closedAfter = played;
      void play();
      exitIfDone();
    });
    return child;
  };
  return { spawnImpl, run };
}

const deliver = async (/** @type {any[]} */ lines) => {
  const { spawnImpl, run } = lineSpawn(lines);
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: tempDir('pb-stdin-work-'), spawnImpl });
  await adapter.deliver({}, { kind: 'user', text: 'Tea or coffee?' }, fakeCtx());
  return run;
};

test('#1975 the turn’s message goes in as one stream-json user message, with the CLI told to read and echo it', { timeout: 10_000 }, async () => {
  const run = await deliver(fixture('block'));
  assert.ok(run.args.includes('--replay-user-messages'), 'the CLI echoes each message it accepts');
  assert.equal(run.args[run.args.indexOf('--input-format') + 1], 'stream-json');
  const lines = run.stdin.split('\n');
  assert.equal(lines.at(-1), '', 'the message ends with a newline');
  assert.equal(lines.length, 2, 'one message');
  const message = JSON.parse(lines[0]);
  assert.equal(message.type, 'user');
  assert.equal(message.message.role, 'user');
  assert.equal(message.message.content.length, 1);
  assert.equal(message.message.content[0].type, 'text');
  assert.match(message.message.content[0].text, /^Tea or coffee\?/);
});

test('#1975 stdin stays open until the result, then closes, when no background task was ever listed', { timeout: 10_000 }, async () => {
  const lines = fixture('block');
  const result = lines.findIndex((e) => e.type === 'result');
  const run = await deliver(lines);
  assert.equal(run.closedAfter, result + 1, 'closed once the result was read, not before');
});

// Each recording replayed through the close rule (tests/fixtures/claude-code/, 2.1.296, the prompt as text as on main),
// with the line where stdin closes, from #2158’s review: never before the report turn the CLI owes for a task that
// ended, which on main reaches the room. Where the stream never lets it close (a report counted that never comes), the
// report grace bounds the idle wait (claude-stdin-owed.test.mjs).
const CLOSES = /** @type {const} */ ([
  ['block', 58, 'no background work: at the result, as on main'],
  ['background-done', 65, 'the job’s report turn (init 36), not the first result (32)'],
  ['background-failed', 68, 'the failed job’s report turn'],
  ['monitor', 150, 'the report turn that starts at 137, not the turn already running when the Monitor ended (136)'],
  ['ledger-push', 233, 'the report turn that starts at 214, not 213'],
  ['ledger-edits', 348, 'the report turn that starts at 293, not 292'],
  ['background-subagent', 59, 'the report turn’s result: its init (47) came before the first turn’s result (58); 61 is an empty turn (num_turns 0)'],
  ['subagent-tree', 274, 'the two background subagents’ report turns; the foreground one (70) gets none'],
  ['background-stopped', null, 'a task the agent stopped itself, which the CLI doesn’t report: the report grace closes it (claude-stdin-owed)'],
  // A foreground subagent or tracked command sends task_notification too, and no turn reports it (critic’s review).
  ['denials', 229, 'a foreground subagent: at the result'],
  ['permission-subagent', 67, 'a foreground subagent: at the result'],
  ['thinking-subagent', 83, 'a foreground subagent: at the result'],
  ['delivery-routes/scenariob-control-noinject', 9, 'a tracked foreground command: at the result'],
  ['delivery-routes/scenariob-framing1-plain-30stool', 14, 'a tracked foreground command: at the result'],
  ['delivery-routes/scenarioB-framing3-hook-refused', 12, 'a tracked foreground command: at the result'],
]);

/** A recording from tests/fixtures/claude-code/, or, named with its folder, from tests/fixtures/. @param {string} name */
const anyFixture = (name) =>
  name.includes('/')
    ? readFileSync(new URL(`fixtures/${name}.jsonl`, import.meta.url), 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l))
    : fixture(name);

for (const [name, line, why] of CLOSES)
  test(`#1975 ${name}: stdin closes at ${line ?? 'no line of the stream'}: ${why}`, () => {
    assert.equal(closedAt(anyFixture(name)), line);
  });

test('#1975 an assistant’s words that look like a result don’t close stdin', () => {
  const stdin = new PassThrough();
  stdin.resume();
  const read = holdStdin(stdin, 'Go', undefined);
  read({ type: 'assistant', message: { content: [{ type: 'text', text: '{"type":"result"}' }] } });
  read({ type: 'system', subtype: 'background_tasks_changed', tasks: [] });
  assert.equal(stdin.writableEnded, false);
  read({ type: 'result', subtype: 'success' });
  assert.equal(stdin.writableEnded, true);
  read({ type: 'result', subtype: 'success' });
});

// Recorded on 2.1.339 (tests/fixtures/delivery-routes/, #2153): a /loop that schedules its next run with ScheduleWakeup,
// with stdin held open (every wakeup fired) and closed at the first result (the CLI exited with one pending).
const recording = (/** @type {string} */ name) =>
  readFileSync(new URL(`fixtures/delivery-routes/claude-2.1.339-${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

/** Reads each event of a recording through holdStdin, and gives the line (from 1) at which stdin closed, or null. */
function closedAt(/** @type {any[]} */ events) {
  const stdin = new PassThrough();
  stdin.resume();
  const read = holdStdin(stdin, 'Go', undefined);
  for (const [i, e] of events.entries()) {
    read(e);
    if (stdin.writableEnded) return i + 1;
  }
  return null;
}

test('#1975 a pending /loop wakeup keeps stdin open past each result, until ScheduleWakeup stops the loop', () => {
  const held = recording('loop-held');
  const results = held.flatMap((e, i) => (e.type === 'result' ? [i + 1] : []));
  assert.equal(results.length, 3, 'the recording has the first turn and two wakeups’ results');
  assert.equal(closedAt(held), results[2], 'stdin closes at the result after ScheduleWakeup {"stop": true}, not before');
});

test('#1975 a result with a wakeup pending doesn’t close stdin, so the CLI doesn’t exit and end the loop', () => {
  // The run whose stdin was closed at its first result: the CLI exited 480 ms later, with the wakeup still pending.
  assert.equal(closedAt(recording('loop-closed')), null);
});

test('#1975 a ScheduleWakeup call that stops the loop, or none at all, or another tool, leaves the first-result close as it was', () => {
  const stop = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'ScheduleWakeup', input: { stop: true } }] } };
  assert.equal(closedAt([stop, { type: 'result', subtype: 'success' }]), 2);
  assert.equal(closedAt([{ type: 'assistant', message: { content: [{ type: 'text', text: 'ScheduleWakeup' }] } }, { type: 'result' }]), 2);
  const bash = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'sleep 60' } }] } };
  assert.equal(closedAt([bash, { type: 'result', subtype: 'success' }]), 2, 'another tool call isn’t a wakeup');
});

// Hand-written, after the recorded events’ shapes (loop-held: the call, its result with tool_use_result, the turn’s
// result): no recorded run ended its loop these ways, or had its call fail.
let calls = 0;
/** A ScheduleWakeup call and its result, as the main conversation’s: scheduled, stopped, or refused. */
function schedule(/** @type {'scheduled' | 'stopped' | 'denied'} */ outcome, { subagent = false } = {}) {
  const id = `toolu_${calls++}`;
  const parent = subagent ? 'toolu_task' : null;
  const input = outcome === 'stopped' ? { stop: true } : { delaySeconds: 60 };
  const results = {
    scheduled: { tool_use_result: { scheduledFor: 1796834940000 } },
    stopped: { tool_use_result: { scheduledFor: 0, stopped: true } },
    denied: { tool_use_result: 'Error: permission denied' },
  };
  return [
    { type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name: 'ScheduleWakeup', input }] } },
    {
      type: 'user',
      parent_tool_use_id: parent,
      message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: outcome === 'denied', content: outcome }] },
      ...results[outcome],
    },
  ];
}
const wakeupStarts = { type: 'command_lifecycle', state: 'started', wakeup_source: 'loop_wakeup' };
const result = { type: 'result', subtype: 'success' };
const said = { type: 'assistant', message: { content: [{ type: 'text', text: 'TICK 3, and that’s the last.' }] } };

test('#1975 a loop whose wakeup turn schedules no new wakeup ends at that turn’s result (hand-written)', () => {
  assert.equal(closedAt([...schedule('scheduled'), result, wakeupStarts, said, result]), 6);
  // Another turn the CLI starts, not a wakeup’s, that schedules nothing leaves the loop pending.
  const other = { type: 'command_lifecycle', state: 'started' };
  assert.equal(closedAt([...schedule('scheduled'), result, other, said, result]), null);
});

test('#1975 a stop ends the loop in a turn the person started too, and a scheduled wakeup without one holds stdin (hand-written)', () => {
  assert.equal(closedAt([...schedule('scheduled'), ...schedule('stopped'), result]), 5);
  assert.equal(closedAt([...schedule('scheduled'), result]), null, 'without stop, the result leaves it pending');
});

test('#1975 a ScheduleWakeup call that’s denied or fails schedules nothing, so stdin closes at the result (hand-written)', () => {
  assert.equal(closedAt([...schedule('denied'), result]), 3, 'refused at the first call');
  assert.equal(closedAt([...schedule('scheduled'), result, wakeupStarts, ...schedule('denied'), result]), 7, 'a wakeup’s reschedule refused');
  const noResult = schedule('scheduled').slice(0, 1); // the call, and no result for it yet
  assert.equal(closedAt([...noResult, result]), 2, 'a call with no result yet schedules nothing');
});

test('#1975 only the result of the agent’s own ScheduleWakeup call counts, and only one that says it’s scheduled (hand-written)', () => {
  const other = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_bash', name: 'Bash', input: {} }] } };
  const otherResult = {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_bash' }] },
    tool_use_result: { scheduledFor: 1796834940000 },
  };
  assert.equal(closedAt([other, otherResult, result]), 3, 'another tool’s result with scheduledFor');
  const [call, answer] = schedule('scheduled');
  assert.equal(closedAt([call, { ...answer, tool_use_result: { scheduledFor: 0 } }, result]), 3, 'scheduledFor 0 schedules nothing');
  const failed = { ...answer, message: { content: [{ ...answer.message.content[0], is_error: true }] } };
  assert.equal(closedAt([call, failed, result]), 3, 'an error result, whatever tool_use_result says');
});

test('#1975 a subagent’s ScheduleWakeup doesn’t hold the main conversation’s stdin (hand-written)', () => {
  assert.equal(closedAt([...schedule('scheduled', { subagent: true }), result]), 3);
});

test('#1975 a wakeup counts only from a message with one tool_result, whatever else it holds (hand-written)', () => {
  const [call, answer] = schedule('scheduled');
  const withText = { ...answer, message: { content: [{ type: 'text', text: 'Scheduled.' }, ...answer.message.content] } };
  assert.equal(closedAt([call, withText, result]), null, 'a text block beside its one result: still scheduled');
  const other = { type: 'tool_result', tool_use_id: 'toolu_other' };
  const twoResults = { ...answer, message: { content: [...answer.message.content, other] } };
  assert.equal(closedAt([call, twoResults, result]), 3, 'two results: tool_use_result could be either’s, so none counts');
});

test('#1975 a command_lifecycle that completes a wakeup’s turn doesn’t start one (hand-written)', () => {
  const completed = { ...wakeupStarts, state: 'completed' };
  assert.equal(closedAt([...schedule('scheduled'), result, completed, said, result]), null, 'the wakeup is still pending');
});

test('#1975 the message written to stdin is the main conversation’s, and stdin is ended once', () => {
  const line = JSON.parse(userLine('Go'));
  assert.ok('parent_tool_use_id' in line && line.parent_tool_use_id === null, 'parent_tool_use_id: null, as the CLI reads a top-level message');
  let ended = 0;
  const stdin = {
    write: () => true,
    end: () => ended++,
    get writableEnded() {
      return ended > 0;
    },
  };
  const read = holdStdin(/** @type {any} */ (stdin), 'Go', undefined);
  read(result);
  read(result);
  assert.equal(ended, 1, 'a later result doesn’t end it again');
});

test('#1975 a background task no snapshot lists still owes its report, by its task_started (hand-written)', () => {
  // In the shape of background-subagent’s task_started (line 21) and task_notification (45), with no snapshot at all.
  const init = { type: 'system', subtype: 'init' };
  const started = { type: 'system', subtype: 'task_started', task_id: 'b9', task_type: 'local_bash', is_backgrounded: true };
  const notified = { type: 'system', subtype: 'task_notification', task_id: 'b9', status: 'completed' };
  assert.equal(closedAt([init, started, notified, result, init, result]), 6, 'at the report turn’s result, not the first (4)');
});

test('#1975 a /loop wakeup’s turn doesn’t pay a report owed: stdin waits for the report turn (hand-written)', () => {
  const init = { type: 'system', subtype: 'init' };
  const listed = { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash' }], waiting_task_ids: [] };
  const empty = { type: 'system', subtype: 'background_tasks_changed', tasks: [], waiting_task_ids: [] };
  // The job ends while a wakeup is pending; the wakeup’s turn stops the loop; then the CLI reports the job.
  const events = [init, listed, ...schedule('scheduled'), result, empty, wakeupStarts, init, ...schedule('stopped'), result, init, result];
  assert.equal(closedAt(events), 13, 'at the report turn’s result, not the wakeup turn’s (11)');
});

test('#1975 a fixed-interval /loop isn’t covered: a CronCreate call closes at the result, as the module comment says', () => {
  const cron = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_cron', name: 'CronCreate', input: { cron: '*/5 * * * *' } }] } };
  assert.equal(closedAt([cron, result]), 2);
});

test('#1975 on a host the message still goes to the daemon as a file, with no stream-json input', async () => {
  const d = createFakeDaemon({ lines: fixtureLines('block') });
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: '/tmp/pb-test-work', ...forbidden() });
  await adapter.deliver({}, { kind: 'user', text: 'Tea or coffee?' }, remoteCtx(d));
  const [start] = starts(d);
  assert.ok(!start.argv.includes('--input-format') && !start.argv.includes('--replay-user-messages'));
});
