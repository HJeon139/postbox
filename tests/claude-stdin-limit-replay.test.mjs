// #1975, slice 2: the limit on a held-open process, replayed from recordings and run through the adapter
// (designs/architecture/background-processes.md, “The limit on a process held open past its result”). The recordings are
// real Claude Code turns (tests/fixtures/claude-code/, claude 2.1.296), cut at the first result and left idle on a fake
// clock, as a person who walks away would leave them.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { mock, test } from 'node:test';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { holdStdin } from '../server/adapters/claude-stdin.mjs';
import { tempDir } from './temp-dirs.mjs';

const MINUTE = 60_000;

/** A recording’s events up to and including its first result. @param {string} name */
function untilFirstResult(name) {
  const lines = readFileSync(new URL(`fixtures/claude-code/${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  return lines.slice(0, lines.findIndex((e) => e.type === 'result') + 1);
}

/** Replays `events` into a held stdin with the default ceiling, and counts the times it ended the process. */
function replay(/** @type {any[]} */ events) {
  const stdin = new PassThrough();
  stdin.resume();
  const ends = { n: 0 };
  const read = holdStdin(stdin, 'Go', undefined, { ceiling: 10 * MINUTE, end: () => ends.n++ });
  for (const e of events) read(e);
  return { stdin, ends };
}

test('#1975 background-done: a real background command left idle 70 minutes is never ended, as main never ends it', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { stdin, ends } = replay(untilFirstResult('background-done'));
    assert.equal(stdin.writableEnded, false, 'held: the command still runs');
    mock.timers.tick(70 * MINUTE);
    assert.equal(ends.n, 0, 'a shell task is exempt from the CLI’s ceiling');
  } finally {
    mock.timers.reset();
  }
});

test('#1975 monitor: a Monitor left idle after the result ends at exactly the ceiling, as the CLI times it out', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { stdin, ends } = replay(untilFirstResult('monitor'));
    assert.equal(stdin.writableEnded, false, 'held: the Monitor still runs');
    mock.timers.tick(10 * MINUTE - 1);
    assert.equal(ends.n, 0);
    mock.timers.tick(1);
    assert.equal(ends.n, 1, 'a Monitor is listed as local_bash, but isn’t exempt');
  } finally {
    mock.timers.reset();
  }
});

/**
 * A CLI that sends `events` once its message arrives, then waits on stdin without exiting, with a high pid so no
 * signal could reach a real process. Its fake `kill` records each signal; SIGINT to its group makes it exit.
 */
function waitingCli(/** @type {any[]} */ events) {
  const signals = /** @type {[number, string | number | undefined][]} */ ([]);
  /** @type {any} */
  let child = null;
  const spawnImpl = () => {
    child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 424_242 });
    child.stdin.once('data', () => {
      for (const e of events) child.stdout.write(`${JSON.stringify(e)}\n`);
    });
    return child;
  };
  const kill = (/** @type {number} */ pid, /** @type {string | number | undefined} */ signal) => {
    signals.push([pid, signal]);
    if (signal === 'SIGINT' && child && !child.exited) {
      child.exited = true;
      setImmediate(() => {
        child.emit('exit', null, 'SIGINT');
        child.emit('close', null, 'SIGINT');
      });
      return true;
    }
    if (signal === 0 && child?.exited) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    return true;
  };
  return { spawnImpl, kill, signals, stdin: () => child?.stdin };
}

const ctx = () => {
  const abort = new AbortController();
  return {
    abort,
    signal: abort.signal,
    mcpUrl: 'http://127.0.0.1:4280/mcp?session=se_1',
    persona: { handle: 'coder', model: 'claude-opus-5-5', permissionMode: 'ask', folder: tempDir('pb-limit-coder-'), description: '', instructions: '' },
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
};

const tick = () => new Promise((r) => setImmediate(r));

test('#1975 the adapter ends a held process at the ceiling the environment sets, by Stop’s own signal to its group', { timeout: 10_000 }, async () => {
  const env = process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
  process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = '30000';
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const events = [
      { type: 'system', subtype: 'init', session_id: 'cc-1' },
      { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'a1', task_type: 'local_agent' }], waiting_task_ids: [] },
      { type: 'result', subtype: 'success', result: 'Started.', session_id: 'cc-1' },
    ];
    const cli = waitingCli(events);
    const adapter = new ClaudeCodeAdapter({
      bin: 'claude',
      workRoot: tempDir('pb-limit-work-'),
      spawnImpl: /** @type {any} */ (cli.spawnImpl),
      kill: cli.kill,
      listProcesses: async () => [],
    });
    let settled = false;
    const turn = adapter.deliver({}, { kind: 'user', text: 'Go' }, ctx()).finally(() => {
      settled = true;
    });
    for (let i = 0; i < 20; i++) await tick();
    assert.equal(cli.stdin()?.writableEnded, false, 'held past the result while the subagent works');
    mock.timers.tick(29_999);
    for (let i = 0; i < 5; i++) await tick();
    assert.deepEqual(cli.signals, [], 'nothing signaled before the ceiling');
    mock.timers.tick(1);
    for (let i = 0; i < 20; i++) await tick();
    assert.deepEqual(cli.signals[0], [-424_242, 'SIGINT'], 'the process group, as Stop signals it');
    assert.equal(cli.stdin()?.writableEnded, false, 'stdin left open, which would start the CLI’s own wait on top');
    mock.timers.tick(10_000);
    await turn;
    assert.ok(settled, 'the turn ends once the process exits');
  } finally {
    mock.timers.reset();
    if (env === undefined) delete process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
    else process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = env;
  }
});
