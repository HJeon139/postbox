// A temporary agent whose process a signal ends is reported to its parent with the signal and what it was running, on
// every harness (#2532; server/adapters/exit-how.mjs). Each child runs on its real adapter, whose CLI is a fake that
// replays a recorded stream up to a command still running, then ends as a killed process does.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { tryCodex } from '../server/adapters/codex-try.mjs';
import { whileRunning, withSignal } from '../server/adapters/exit-how.mjs';
import { KiroCliAdapter } from '../server/adapters/kiro-cli.mjs';
import { startAgent } from '../server/children.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { fakeAppServer } from './codex-fixture.mjs';
import { rig, running, settled } from './remote-turns-helpers.mjs';
import { ScriptedAdapter } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A recording’s first lines, up to and with the one that matches. */
function upTo(path, match) {
  const lines = readFileSync(new URL(`fixtures/${path}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n');
  const end = lines.findIndex((l) => match.test(l));
  assert.notEqual(end, -1, `${path} has a line that matches ${match}`);
  return lines.slice(0, end + 1);
}

/** Ends a fake process as Node reports one: its streams end, then exit and close. */
function die(child, code, signal) {
  Object.assign(child, { exitCode: code, signalCode: signal });
  child.stdout.end();
  child.stderr.end();
  setTimeout(() => {
    child.emit('exit', code, signal);
    child.emit('close', code, signal);
  }, 10);
}

/** A CLI that prints the lines, then ends. */
const printing = (lines, code, signal) => () => {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  child.kill = () => {};
  setTimeout(() => {
    for (const l of lines) child.stdout.write(`${l}\n`);
    setTimeout(() => die(child, code, signal), 20);
  }, 5);
  return child;
};

/** A Codex app-server that starts the turn, reports the lines as its own thread’s, then ends. */
const codexServer = (lines, code, signal) => () => {
  const seen = [];
  const child = fakeAppServer(seen, { hold: true });
  child.stdin.on('data', (chunk) => {
    if (!chunk.toString().includes('"turn/start"')) return;
    setTimeout(() => {
      for (const l of lines) {
        const msg = JSON.parse(l);
        Object.assign(msg.params, { threadId: 'thr_fake', turnId: 'turn_fake' });
        child.stdout.write(`${JSON.stringify(msg)}\n`);
      }
      setTimeout(() => die(child, code, signal), 20);
    }, 5);
  });
  return child;
};

const claudeLines = () => upTo('claude-code/ledger-edits', /"type":"assistant".*"name":"Bash"/);
const HARNESSES = {
  'claude-code': {
    name: 'Claude Code',
    command: /the command “[^”]*(git|ls|cat|pwd|python)[^”]*”/,
    adapter: (root, end, lines = claudeLines()) =>
      new ClaudeCodeAdapter({ bin: 'claude', workRoot: root, spawnImpl: printing(lines, ...end), listProcesses: async () => [] }),
  },
  codex: {
    name: 'Codex app-server',
    command: /the command “pwd && rg --files[^”]*”/,
    adapter: (root, end) =>
      new CodexAdapter({
        bin: 'codex',
        workRoot: root,
        spawnImpl: codexServer(upTo('codex-app-server/ledger-edits', /"item\/started".*"commandExecution"/).slice(-1), ...end),
        listProcesses: async () => [],
      }),
  },
  'kiro-cli': {
    name: 'Kiro',
    command: /the command “[^”]+”/,
    adapter: (root, end) =>
      new KiroCliAdapter({
        bin: 'kiro-cli',
        workRoot: root,
        isolatedHome: join(root, 'home'),
        env: { KIRO_HOME: join(root, 'kiro') }, // never the real ~/.kiro
        spawnImpl: printing(upTo('kiro-cli/auto-shell', /"sessionUpdate":"tool_call","toolCallId":"run_command/), ...end),
        listProcesses: async () => [],
      }),
  },
  'antigravity-cli': {
    name: 'Antigravity',
    command: /the command “git status --short”/,
    adapter: (root, end) => {
      const agy = new AntigravityCliAdapter({
        bin: 'agy',
        workRoot: root,
        settingsFile: join(root, 'settings.json'),
        hookProbe: async () => ({ ok: true }),
        spawnImpl: printing(upTo('antigravity-cli/ledger-edits', /"state":"ACTIVE".*"tool_name":"run_command"/), ...end),
        listProcesses: async () => [],
      });
      // Its own folderFor asks git for a worktree, and a unit test starts no process.
      return Object.assign(agy, { folderFor: async () => root });
    },
  },
};

/** What a parent hears of a temporary agent on a harness whose CLI ends so, after printing its lines if they’re given. */
async function parentHears(backend, end, lines) {
  const root = tempDir('pb-exit-how-');
  const parent = new ScriptedAdapter();
  const rt = new Runtime({
    store: new Store(null),
    adapters: new AdapterRegistry().register(parent).register(HARNESSES[backend].adapter(join(root, 'work'), end, lines)),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, workRoot: join(root, 'work') },
  });
  parent.rt = rt;
  rt.store.emit('project', { id: 'p1', name: 'P', folder: root });
  const boss = rt.createPersona({ handle: 'boss', tools: ['shell', 'web.fetch'] });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [boss.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  let release = () => {};
  const held = new Promise((r) => {
    release = () => r(undefined);
  });
  let started;
  parent.next.push(async () => {
    started = await startAgent(rt, se.id, arrange.liveTurn(rt, se.id), { task: 'Run the loop', harness: backend, here: true });
    await held;
  });
  rt.sendMessage(t.id, { text: '@boss go' });
  const heard = () => arrange.waitingEntries(rt, se.id).find((e) => e.source === 'result')?.text;
  for (let i = 0; i < 600 && !heard(); i++) await new Promise((r) => setTimeout(r, 5));
  const text = heard();
  release();
  assert.ok(text, `the parent heard from its helper (${JSON.stringify(started)})`);
  return text;
}

for (const [backend, { name, command }] of Object.entries(HARNESSES)) {
  test(`#2532: a ${backend} helper a signal ends is reported with the signal and the command it was running`, async () => {
    const text = await parentHears(backend, [null, 'SIGKILL']);
    assert.match(text, new RegExp(`${name} was ended by SIGKILL while running ${command.source}`));
    assert.doesNotMatch(text, /code null/);
  });

  test(`#2532: a ${backend} helper whose CLI exits with a code is reported with the code`, async () => {
    const text = await parentHears(backend, [7, null]);
    assert.match(text, new RegExp(`${name} exited with code 7`));
    assert.doesNotMatch(text, /while running/);
  });
}

test('#2532: a command that already finished isn’t named as running, only the one still open', async () => {
  // Its first Bash call, `ls nope-missing`, has its result before the second starts.
  const lines = upTo('claude-code/ledger-edits', /^{"type":"assistant".*"name":"Bash","input":{"command":"sleep 2/);
  const text = await parentHears('claude-code', [null, 'SIGKILL'], lines);
  assert.match(text, /Claude Code was ended by SIGKILL while running the command “sleep 2; echo bg-done”\./);
  assert.doesNotMatch(text, /nope-missing/);
});

/** A failed turn’s words, as turn-finish.mjs gives them, for a process SIGKILL ended with these Bash commands open. */
function killedWhileRunning(...commands) {
  const error = withSignal(new Error('Claude Code was ended by SIGKILL.'), 'SIGKILL');
  const seenCalls = new Map(commands.map((command, i) => [`call${i}`, { name: 'Bash', input: { command }, state: 'open' }]));
  return whileRunning(error.message, error, { seenCalls });
}

test('#2532: a long command is named by its first 120 characters', () => {
  const said = killedWhileRunning(`echo ${'x'.repeat(300)}`);
  assert.match(said, new RegExp(`while running the command “echo ${'x'.repeat(114)}…”\\.$`));
});

test('#2532: what was still running is named in 160 characters in all, however many calls were open', () => {
  const said = killedWhileRunning('a'.repeat(100), 'b'.repeat(100), 'c'.repeat(100));
  const named = said.slice(said.indexOf('while running ') + 'while running '.length, -1);
  assert.equal(named.length, 160);
  assert.match(named, /^the command “c{100}” and the command “b+…$/);
});

test('#2532: a command named as running has no secret values in it', () => {
  const named = (command) => /the command “(.*)”\.$/.exec(killedWhileRunning(command))?.[1];
  assert.equal(named('export GH_TOKEN=abc && gh pr list'), 'export GH_TOKEN=… && gh pr list');
  assert.equal(named('API_KEY="a b" db_password=\'c\' NODE_ENV=test npm start'), 'API_KEY=… db_password=… NODE_ENV=test npm start');
  assert.equal(named('curl -H "Authorization: Bearer abc" https://example.com'), 'curl -H "Authorization: Bearer …" https://example.com');
  assert.equal(named('curl -H \'Authorization: abc\' -H "X: Bearer def" .'), 'curl -H \'Authorization: …\' -H "X: Bearer …" .');
});

test('#2532: a turn on a host whose harness a signal ends says the signal and the command it was running', async () => {
  const r = rig({ daemon: { lines: [] } });
  const turn = await running(r);
  for (const line of claudeLines()) r.d.append(turn, line);
  r.d.end(turn, { code: null, signal: 'SIGKILL' });
  await settled(r);
  const reply = r.store.items(r.t.id).findLast((i) => i.kind === 'agent');
  assert.match(reply.error, new RegExp(`Claude Code was ended by SIGKILL while running ${HARNESSES['claude-code'].command.source}`));
});

test('#2532: trying a model on Codex says the signal that ended its app-server', async () => {
  const cwd = tempDir('pb-exit-how-try-');
  const spawn = () => {
    const child = fakeAppServer([], { hold: true });
    setTimeout(() => die(child, null, 'SIGTERM'), 10);
    return child;
  };
  const tried = tryCodex({ bin: 'codex', spawn, kill: () => {}, list: async () => [] }, 'gpt-5', { cwd, signal: new AbortController().signal });
  await assert.rejects(tried, /Codex app-server was ended by SIGTERM before the turn completed/);
});
