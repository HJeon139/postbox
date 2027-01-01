// #1712: every Claude Code turn Postbox starts, on this computer and on a host, names Postbox’s react in
// CLAUDE_CODE_TERMINAL_MCP_TOOLS, so a turn whose last call is a reaction may end with no text instead of being
// re-prompted for a line. The list is merged with the one the person or the host already set, never replaced
// (shared/terminal-tools.mjs). The local turn plays the recorded model-effort.jsonl (claude 2.1.296); the host turn
// runs against tests/fake-daemon.mjs and the in-process daemon of tests/remote-daemon-setup.mjs.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { claudeArgs } from '../server/adapters/claude-code-args.mjs';
import { POSTBOX_REACT_TOOL, POSTBOX_SERVER } from '../server/adapters/setup.mjs';
import { formatLint, lintMessage } from '../server/checks.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import { TURN_FILES } from '../shared/remote-protocol.mjs';
import { TERMINAL_TOOLS_VAR, terminalToolsEnv, withTerminalTool } from '../shared/terminal-tools.mjs';
import { forbidden, remoteCtx, starts } from './claude-code-remote-fixture.mjs';
import { createFakeDaemon, fixtureLines } from './fake-daemon.mjs';
import { hello, setup, startMsg } from './remote-daemon-setup.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A recorded claude stream from tests/fixtures/claude-code/, by name. @param {string} name */
const recorded = (name) =>
  readFileSync(new URL(`fixtures/claude-code/${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
const RECORDED = recorded('model-effort');

/** A turn context whose callbacks do nothing, as tests/claude-code.test.mjs’s fakeCtx. */
const quietCtx = () => ({
  signal: new AbortController().signal,
  mcpUrl: 'http://127.0.0.1:4280/mcp?session=se_1',
  persona: { handle: 'coder', model: 'claude-opus-5-5', permissionMode: 'ask', folder: tempDir('pb-test-terminal-'), description: '', instructions: '' },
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
});

/**
 * A claude that records the options it was started with, plays the recorded turn, and exits 0. Given `failed`, its first
 * run plays that failed run instead, says its result’s errors on stderr as the CLI does, and exits 1.
 * @param {any[] | null} [failed]
 */
function recordingSpawn(failed = null) {
  const seen = [];
  const spawnImpl = (_bin, _args, opts) => {
    seen.push(opts);
    const fails = failed && seen.length === 1;
    const lines = fails ? failed : RECORDED;
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 1 });
    setImmediate(() => {
      for (const l of lines) child.stdout.write(`${JSON.stringify(l)}\n`);
      if (fails) child.stderr.write(`${(lines.at(-1)?.errors ?? []).join('\n')}\n`);
      child.stdout.end();
      child.stderr.end();
      setTimeout(() => child.emit('close', fails ? 1 : 0), 5);
    });
    return child;
  };
  return { seen, spawnImpl };
}

/** The env of a local turn’s claude. @param {any} [message] */
async function localTurnEnv(message = { kind: 'user', text: 'Hi' }) {
  const { seen, spawnImpl } = recordingSpawn();
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: tempDir('pb-test-terminal-work-'), spawnImpl });
  await adapter.deliver({}, message, quietCtx());
  return seen[0].env;
}

/** Sets the variable in this process’s environment for one test, or unsets it. @param {any} t @param {string} [value] */
function inherit(t, value) {
  const before = process.env[TERMINAL_TOOLS_VAR];
  if (value === undefined) delete process.env[TERMINAL_TOOLS_VAR];
  else process.env[TERMINAL_TOOLS_VAR] = value;
  t.after(() => {
    if (before === undefined) delete process.env[TERMINAL_TOOLS_VAR];
    else process.env[TERMINAL_TOOLS_VAR] = before;
  });
}

test('#1712: Postbox’s react is named by the server Postbox registers, on this computer and on a host', () => {
  assert.equal(POSTBOX_REACT_TOOL, `mcp__${POSTBOX_SERVER}__react`);
  assert.ok(
    TOOL_DEFS.some((d) => d.name === 'react'),
    'Postbox’s server offers a tool named react',
  );
  const args = claudeArgs({ persona: {}, sessionId: 's', mcpUrl: 'http://x/mcp', guide: 'G', resume: false });
  const servers = Object.keys(JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers);
  assert.deepEqual(
    servers.map((s) => `mcp__${s}__react`),
    [POSTBOX_REACT_TOOL],
  );
});

test('#1712: a local Claude Code turn starts with Postbox’s react in its terminal tools, and the rest of the environment', async (t) => {
  inherit(t);
  const env = await localTurnEnv();
  assert.equal(env[TERMINAL_TOOLS_VAR], POSTBOX_REACT_TOOL);
  assert.equal(env.PATH, process.env.PATH, 'the rest of this process’s environment still goes');
});

test('#1712: a local turn keeps the terminal tools the person set, and appends Postbox’s react', async (t) => {
  inherit(t, 'mcp__other__react,mcp__notes__done');
  const env = await localTurnEnv();
  assert.equal(env[TERMINAL_TOOLS_VAR], `mcp__other__react,mcp__notes__done,${POSTBOX_REACT_TOOL}`);
});

test('#1712: a local turn doesn’t name Postbox’s react twice when the person’s list already has it', async (t) => {
  inherit(t, `mcp__other__react, ${POSTBOX_REACT_TOOL}`);
  const env = await localTurnEnv();
  assert.equal(env[TERMINAL_TOOLS_VAR], `mcp__other__react, ${POSTBOX_REACT_TOOL}`, 'the list as it was');
});

test('#1712: the merge keeps every name once, and the rest of the environment', () => {
  assert.equal(withTerminalTool(undefined, 'mcp__a__b'), 'mcp__a__b');
  assert.equal(withTerminalTool('', 'mcp__a__b'), 'mcp__a__b');
  assert.equal(withTerminalTool('mcp__x__y', 'mcp__a__b'), 'mcp__x__y,mcp__a__b');
  assert.equal(withTerminalTool('mcp__a__b,mcp__x__y', 'mcp__a__b'), 'mcp__a__b,mcp__x__y');
  assert.deepEqual(terminalToolsEnv({ HOME: '/h' }, 'mcp__a__b'), { HOME: '/h', [TERMINAL_TOOLS_VAR]: 'mcp__a__b' });
});

test('#1712: a turn on a host sends Postbox’s react as its terminal tools, by the name its shim registers', async () => {
  const d = createFakeDaemon({ lines: fixtureLines('block') });
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: '/tmp/pb-test-work', ...forbidden() });
  await adapter.deliver({}, { kind: 'user', text: 'Hi' }, remoteCtx(d));
  const [start] = starts(d);
  assert.equal(start.env[TERMINAL_TOOLS_VAR], POSTBOX_REACT_TOOL);
  const servers = JSON.parse(start.argv[start.argv.indexOf('--mcp-config') + 1]).mcpServers;
  assert.deepEqual(
    Object.entries(servers).map(([name, s]) => [`mcp__${name}__react`, s.type]),
    [[start.env[TERMINAL_TOOLS_VAR], 'stdio']],
    'the one server, the host’s shim, is the one the name points at',
  );
});

// #2519: a lint turn that asks for no reply, such as one that asks to show a block and define “Step 2”, may end after
// any of Postbox’s tools. Without this, Claude Code re-prompted it after define_term (“Your previous response had no
// visible output…”), so each lint turn cost a second model request and posted “I defined Step 2 in the glossary” to
// the person’s conversation.
const termsLint = lintMessage([{ code: 'undefined-term', message: 'Step 2', scope: { kind: 'term', term: 'Step 2' } }]);
const diagramLint = lintMessage([{ code: 'parse', message: 'It doesn’t parse.', scope: { kind: 'diagram', index: 0, excerpt: 'flowchart' } }]);
const htmlLint = lintMessage([{ code: 'raw-html', message: 'It has raw HTML (<div>).', scope: { kind: 'reply' } }]);
const postboxTools = TOOL_DEFS.map((d) => `mcp__${POSTBOX_SERVER}__${d.name}`);

test('#2519: a local lint turn that asks for no reply names every Postbox tool as terminal, define_term included', async (t) => {
  inherit(t);
  assert.match(formatLint(termsLint), /end your turn without writing anything/, 'the lint turn asks for no reply');
  const names = (await localTurnEnv(termsLint))[TERMINAL_TOOLS_VAR].split(',');
  assert.ok(names.includes(`mcp__${POSTBOX_SERVER}__define_term`), names.join(','));
  assert.deepEqual(names, postboxTools);
});

test('#2519: a lint turn that asks for a reply, and every other turn, names only Postbox’s react', async (t) => {
  inherit(t);
  assert.doesNotMatch(formatLint(diagramLint), /without writing anything/, 'a diagram’s lint turn asks for a corrected version');
  assert.equal((await localTurnEnv(diagramLint))[TERMINAL_TOOLS_VAR], POSTBOX_REACT_TOOL);
  assert.doesNotMatch(formatLint(htmlLint), /without writing anything/, 'raw HTML’s lint turn asks for a corrected part');
  assert.equal((await localTurnEnv(htmlLint))[TERMINAL_TOOLS_VAR], POSTBOX_REACT_TOOL);
  assert.equal((await localTurnEnv({ kind: 'agent', from: '@lead', text: 'Step 2?' }))[TERMINAL_TOOLS_VAR], POSTBOX_REACT_TOOL);
});

test('#2519: a no-reply lint turn that starts over, its session gone or its fork point missing, keeps every Postbox tool', async (t) => {
  inherit(t);
  const restarts = [
    ['resume-missing', { claudeSessionId: '00000000-0000-4000-8000-0000000000aa' }],
    ['fork-point-missing', { fork: { claudeSessionId: '00000000-0000-4000-8000-0000000000bb', uuid: 'u1' } }],
  ];
  for (const [name, state] of restarts) {
    const { seen, spawnImpl } = recordingSpawn(recorded(name));
    const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: tempDir('pb-test-terminal-work-'), spawnImpl });
    await adapter.deliver({}, termsLint, { ...quietCtx(), state, saveState: (/** @type {any} */ p) => Object.assign(state, p) });
    assert.equal(seen.length, 2, `${name}: the turn ran again`);
    assert.deepEqual(seen[1].env[TERMINAL_TOOLS_VAR].split(','), postboxTools, name);
  }
});

test('#2519: a lint turn on a host that asks for no reply sends every Postbox tool as terminal', async () => {
  const d = createFakeDaemon({ lines: fixtureLines('block') });
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: '/tmp/pb-test-work', ...forbidden() });
  await adapter.deliver({}, termsLint, remoteCtx(d));
  assert.deepEqual(starts(d)[0].env[TERMINAL_TOOLS_VAR].split(','), postboxTools);
});

/** Starts turn t1 on an in-process daemon whose environment is `env`, and returns the env its start.json records. */
async function hostRecordEnv(env, sent) {
  const s = setup({ env: { PATH: '/usr/bin', ...env } });
  try {
    const c = await hello(s);
    c.send('start', startMsg('t1', { env: sent }));
    await c.msgs.next('started');
    return JSON.parse(readFileSync(s.p.turn('t1', TURN_FILES.start), 'utf8')).env;
  } finally {
    await s.done();
  }
}

test('#1712: the host’s daemon adds the name the laptop sends to the host’s own list, and doesn’t double it', async () => {
  const sent = { [TERMINAL_TOOLS_VAR]: POSTBOX_REACT_TOOL };
  assert.equal((await hostRecordEnv({}, sent))[TERMINAL_TOOLS_VAR], POSTBOX_REACT_TOOL);
  assert.equal((await hostRecordEnv({ [TERMINAL_TOOLS_VAR]: 'mcp__host__done' }, sent))[TERMINAL_TOOLS_VAR], `mcp__host__done,${POSTBOX_REACT_TOOL}`);
  const already = `${POSTBOX_REACT_TOOL},mcp__host__done`;
  assert.equal((await hostRecordEnv({ [TERMINAL_TOOLS_VAR]: already }, sent))[TERMINAL_TOOLS_VAR], already);
  // A start that doesn’t set the list leaves the host’s own to the runner, which inherits it.
  const none = await hostRecordEnv({ [TERMINAL_TOOLS_VAR]: 'mcp__host__done' }, { CLAUDE_CODE_ENTRYPOINT: 'postbox' });
  assert.equal(Object.hasOwn(none, TERMINAL_TOOLS_VAR), false);
});
