// An Antigravity turn on a host, as Postbox starts it (#2315, server/adapters/agy-remote.mjs), against the fake daemon, and
// the plugin as the host writes and removes it (server/remote/host/cleanup-plugin.mjs). The whole turn, with the real
// daemon and hook, is tests/integration/remote-agy.test.mjs.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { agyHookVars } from '../server/adapters/agy-hook-env.mjs';
import { AGY_REMOTE } from '../server/adapters/agy-remote.mjs';
import { tryAgy } from '../server/adapters/agy-try.mjs';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { runAgyHook } from '../server/remote/host/agy-hook.mjs';
import { askShim } from '../server/remote/host/agy-hook-ask.mjs';
import { createCleanup } from '../server/remote/host/cleanup.mjs';
import { hostPaths, MESSAGE_FILE, message } from '../shared/remote-protocol.mjs';
import { FOLDER, HOME, setup as kiroSetup, SHIM, startOf } from './kiro-cli-remote-fixture.mjs';
import { setup as daemonSetup, hello, PROGRAMS_FOUND, startMsg, until } from './remote-daemon-setup.mjs';
import { tempDir } from './temp-dirs.mjs';

const stream = (/** @type {string} */ name) =>
  readFileSync(new URL(`fixtures/antigravity-cli/${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n');

/** A turn’s context on the fake host, and an agy adapter that fails the test if it spawns here. */
async function setup(persona = {}, remote = {}) {
  const s = await kiroSetup({ persona: { id: 'pe_gem', handle: 'gem', model: 'gemini-3.8-flash-high', permissionMode: 'auto', ...persona }, remote });
  const agy = (/** @type {string} */ version) => ({ ...s.ctx.remote.welcome, harnesses: [{ name: 'antigravity-cli', path: '/x/agy', version, looked: [] }] });
  s.ctx.remote.welcome = agy('1.5.31');
  const no = () => assert.fail('A remote turn never spawns here.');
  const adapter = new AntigravityCliAdapter({
    workRoot: join(s.root, 'work'),
    spawnImpl: /** @type {any} */ (no),
    settingsFile: join(s.root, 'settings.json'),
  });
  return { ...s, adapter, agy };
}
/** Delivers a message, plays a recorded stream as its turn, and gives the start it sent. */
async function deliver(s, name = 'first', message = { kind: 'user', text: '/hello there' }) {
  const turn = s.adapter.deliver({ id: 'se_1' }, message, s.ctx);
  const start = await startOf(s.d);
  for (const l of stream(name)) s.d.append(start.turn, l);
  s.d.end(start.turn, { code: 0, signal: null });
  await turn;
  return start;
}

test('#2315 the start: agy works in the host folder, its plugin names the shim, and only the hook’s variables cross', async () => {
  const s = await setup({ tools: ['web.fetch'] });
  const start = await deliver(s);
  assert.equal(start.harness, 'antigravity-cli');
  assert.equal(start.folder, FOLDER);
  assert.deepEqual(start.argv.slice(-5), ['--add-dir', FOLDER, '--input-format', 'stream-json', '--print=']);
  const message = JSON.parse(start.files.find((f) => f.name === MESSAGE_FILE).text);
  assert.equal(message.event, 'user');
  assert.match(message.message.content, /^\/hello there/);
  assert.deepEqual([start.agentPlugin.name, start.agentPlugin.hook], ['agy.pe_gem.se_1', true]);
  const file = (/** @type {string} */ path) => start.agentPlugin.files.find((f) => f.path === path)?.text;
  assert.deepEqual(JSON.parse(file('mcp_config.json')).mcpServers.postbox, { command: '/usr/bin/node', args: [SHIM, start.turn], timeoutSeconds: 660 });
  assert.ok(file('skills/visual-explainer/SKILL.md'), 'Postbox’s skills go with it');
  assert.ok(file('rules/AGENTS.md').includes(`${HOME}/.gemini/antigravity-cli/mcp/postbox_postbox`), 'the host’s schema folder');
  assert.ok(file('rules/AGENTS.md').length <= 12_000);
  assert.deepEqual(Object.keys(start.env).sort(), [...AGY_REMOTE.env].sort());
  assert.equal(start.env.POSTBOX_AGY_TURN, start.turn);
  assert.deepEqual(JSON.parse(start.env.POSTBOX_AGY_FOLDERS), [`${HOME}/postbox-work/agy.pe_gem.se_1`, FOLDER]);
  assert.ok(!JSON.stringify(start).includes('/Users/me'), 'no folder of this computer’s crosses');
  assert.ok(!existsSync(join(s.root, 'settings.json')) && !existsSync(join(s.root, 'work')), 'nothing is written here');
  assert.equal(s.calls.text, 'hello there\n');
});

test('#2315 a file attached to the message is readable with no card, by its path on the host', async () => {
  const a = { kind: 'file', name: 'notes.txt' };
  const s = await setup({}, { attachments: [{ of: a, name: '1-notes.txt', base64: 'aGk=' }] });
  const start = await deliver(s, 'first', { kind: 'user', text: 'Read it.', attachments: [a] });
  const at = `${HOME}/.postbox-remote/0.10.0/`.replace('0.10.0/', `turns/${start.turn}/attachments/1-notes.txt`);
  assert.deepEqual(JSON.parse(start.env.POSTBOX_AGY_READS), [at]);
  assert.ok(JSON.parse(start.files[0].text).message.content.includes(at));
});

test('#2315 Run everything runs with the hook when it has something to refuse, as it does here, and without it when not', async () => {
  const start = await deliver(await setup({ permissionMode: 'bypass', tools: ['shell', 'web.fetch'], canPublish: true }));
  assert.equal(start.agentPlugin.hook, false);
  assert.deepEqual(start.env, {});
  assert.equal((await deliver(await setup({ permissionMode: 'bypass', tools: ['shell', 'web.fetch'] }))).agentPlugin.hook, true);
});

test('#2315 an agy too old for Postbox’s hook starts nothing, and says what to do', async () => {
  const s = await setup();
  s.ctx.remote.welcome = s.agy('1.4.6');
  await assert.rejects(
    s.adapter.deliver({ id: 'se_1' }, { kind: 'user', text: 'hi' }, s.ctx),
    /on this host is 1\.4\.6.*needs 1\.4\.7 or newer\. Run agy update/,
  );
  assert.equal(s.d.received.filter((m) => m.type === 'start').length, 0);
});

test('#2315 a subagent on a host shows as a step, and its log, which is there, isn’t looked for here', async () => {
  const s = await setup();
  await deliver(s, 'subagent');
  assert.ok(s.calls.activity.length > 0);
});

test('#2315 an agent on a host has no worktree here: a command of yours runs in the project’s folder', async () => {
  const folder = tempDir('pb-agy-project-');
  const git = () => assert.fail('no git runs for it here');
  const adapter = new AntigravityCliAdapter({ workRoot: join(folder, 'work'), git });
  assert.equal(await adapter.folderFor({ id: 'pe_gem', handle: 'gem', remote: { hostId: 'h1' } }, { id: 'p1', folder }), folder);
});

test('#2315 trying a model on a host sends its one line on stdin', async () => {
  const seen = { args: /** @type {string[]} */ ([]), input: '' };
  const spawnOnHost = () => (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), remote: true });
    seen.args = args;
    child.stdin.on('data', (b) => {
      seen.input += b;
    });
    child.stdin.on('end', () => {
      child.stdout.end(`${stream('first').join('\n')}\n`, () => setTimeout(() => child.emit('close', 0), 5));
    });
    return child;
  };
  await tryAgy(new AntigravityCliAdapter({ workRoot: '/tmp/x' }), 'gemini-3.8-flash-high', { cwd: '/tmp', signal: new AbortController().signal, spawnOnHost });
  assert.equal(seen.args.at(-1), '--print=');
  assert.deepEqual(JSON.parse(seen.input), { event: 'user', message: { content: 'Reply with the word OK.' } });
});

test('#2315 a start can’t name a file outside the plugin, its hooks, or a plugin for another backend', () => {
  const plugin = { name: 'agy.pe_1.se_1', files: [{ path: 'rules/AGENTS.md', text: 'x' }], hook: true };
  const build = (/** @type {object} */ agentPlugin, harness = 'antigravity-cli') =>
    message('postbox-to-daemon', 'start', { turn: 't1', harness, folder: FOLDER, argv: [], env: {}, stdin: 'none', files: [], agentPlugin });
  assert.ok(build(plugin));
  assert.throws(() => build(plugin, 'codex'), /only for antigravity-cli/);
  assert.throws(() => build({ ...plugin, name: '../x' }), /plain folder name/);
  // hooks.json is the host’s to write: one from here could name any command.
  for (const path of ['../x', 'rules/../../x', '/etc/x', '.turn', 'hooks.json'])
    assert.throws(() => build({ ...plugin, files: [{ path, text: 'x' }] }), /must be a file’s path in the plugin/, path);
});

// ── On the host ─────────────────────────────────────────────────────────────────────

const NAME = 'agy.pe_gem.se_1';
/** A hook that answers the host’s check as Postbox’s does. */
const answering = () => {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} });
  child.stdin.resume().on('end', () => child.stdout.end('{"decision":"deny"}', () => setImmediate(() => child.emit('close', 0))));
  return child;
};

/** A host home with two turns’ folders, and its cleanup. */
function host() {
  const home = tempDir('pb-agy-host-');
  const paths = hostPaths(home, '0.10.0');
  for (const t of ['t1', 't2']) mkdirSync(paths.turn(t), { recursive: true });
  const cl = createCleanup({ home, version: '0.10.0', paths, settings: () => ({ logRetention: 1e9, logMaxBytes: 1e9 }), sameProcess: () => false });
  const write = (/** @type {string} */ turn, hook = true) =>
    cl.writeAgentPlugin(turn, {
      name: NAME,
      files: [{ path: 'rules/AGENTS.md', text: turn }],
      hook,
      node: process.execPath,
      spawn: /** @type {any} */ (answering),
    });
  return { home, cl, write, start: join(home, 'postbox-work', NAME), plugin: join(home, 'postbox-work', NAME, '.agents', 'plugins', 'postbox') };
}

test('#2315 the host writes the plugin with its own hook, and a turn’s end leaves a later turn’s plugin alone', async () => {
  const h = host();
  await h.write('t1');
  const { command } = JSON.parse(readFileSync(join(h.plugin, 'hooks.json'), 'utf8')).postbox.PreToolUse[0].hooks[0];
  assert.match(command, /\/server\/remote\/host\/agy-hook\.mjs'?$/);
  await h.write('t2');
  await h.cl.dropOutside('t1');
  assert.equal(readFileSync(join(h.plugin, 'rules', 'AGENTS.md'), 'utf8'), 't2');
  writeFileSync(join(h.start, 'kept.txt'), 'the agent’s');
  await h.cl.dropOutside('t2');
  assert.ok(!existsSync(join(h.start, '.agents')) && existsSync(join(h.start, 'kept.txt')));
});

test('#2230 a turn’s end removes the folder its agy started in, unless the agent left a file there, and the next turn makes it again', async () => {
  const h = host();
  for (const turn of ['t1', 't2']) {
    await h.write(turn);
    assert.ok(existsSync(h.plugin));
    await h.cl.dropOutside(turn);
    assert.ok(!existsSync(h.start), `after ${turn}`);
  }
  await h.write('t1');
  mkdirSync(join(h.start, 'notes'));
  writeFileSync(join(h.start, 'notes', 'kept.txt'), 'the agent’s');
  await h.cl.dropOutside('t1');
  assert.equal(readFileSync(join(h.start, 'notes', 'kept.txt'), 'utf8'), 'the agent’s');
});

test('#2230 the sweep removes the empty ones an earlier version left, and no other folder', async () => {
  const h = host();
  const at = (/** @type {string} */ name) => join(h.home, 'postbox-work', name);
  for (const name of ['agy.pe_old.se_old', 'agy.pe_kept.se_kept', 'agent.pe_1', 'children']) mkdirSync(at(name), { recursive: true });
  writeFileSync(join(at('agy.pe_kept.se_kept'), 'kept.txt'), 'the agent’s');
  await h.write('t1');
  await h.cl.sweep();
  assert.ok(!existsSync(at('agy.pe_old.se_old')));
  for (const name of ['agy.pe_kept.se_kept', 'agent.pe_1', 'children']) assert.ok(existsSync(at(name)), name);
});

test('#2315 the host writes and deletes nothing through a link the agent left in its folder', async () => {
  const h = host();
  const theirs = join(h.home, 'theirs');
  mkdirSync(join(theirs, 'plugins', 'postbox'), { recursive: true });
  writeFileSync(join(theirs, 'plugins', 'postbox', '.turn'), 't1');
  mkdirSync(h.start, { recursive: true });
  symlinkSync(theirs, join(h.start, '.agents'));
  await assert.rejects(h.write('t1', false), /leads somewhere else/);
  writeFileSync(hostPaths(h.home, '0.10.0').turn('t1', '.agent-plugin.json'), JSON.stringify({ name: NAME }));
  await h.cl.dropOutside('t1');
  assert.ok(existsSync(join(theirs, 'plugins', 'postbox', '.turn')));
});

test('#2315 a start that fails after its plugin is written leaves no plugin, and the same turn can start again', async () => {
  const agy = { name: 'antigravity-cli', path: '/home/user/.local/bin/agy', version: '1.5.31', looked: [] };
  const s = daemonSetup({ findPrograms: async () => ({ ...structuredClone(PROGRAMS_FOUND), harnesses: [agy] }) });
  try {
    const c = await hello(s);
    const plugin = join(s.home, 'postbox-work', NAME, '.agents', 'plugins', 'postbox');
    const files = [{ path: 'rules/AGENTS.md', text: 'x' }];
    const start = startMsg('t1', { harness: 'antigravity-cli', agentPlugin: { name: NAME, files, hook: false } });
    const launching = Promise.withResolvers();
    s.state.launching = launching.promise;
    c.send('start', start);
    await until(() => s.launches.length === 1, 'the launch');
    assert.ok(existsSync(plugin), 'it’s there as its runner launches');
    launching.reject(new Error('no more processes'));
    assert.match((await c.msgs.next('error')).message, /no more processes/);
    assert.ok(!existsSync(plugin));
    s.state.launching = null;
    c.send('start', start);
    await c.msgs.next('started');
    assert.ok(existsSync(plugin));
  } finally {
    await s.done();
  }
});

// ── How the hook asks there ─────────────────────────────────────────────────────────

/** A shim that answers a request with `lines` and ends. */
const shimSaying = (/** @type {string[]} */ ...lines) =>
  /** @type {any} */ (
    () => {
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
      child.stdout.end(lines.map((l) => `${l}\n`).join(''), () => setImmediate(() => child.emit('close', 0)));
      return child;
    }
  );
const REQUEST = JSON.stringify({ jsonrpc: '2.0', id: 'q1', method: 'tools/call', params: {} });

test('#2315 the hook’s question gets its own answer from the shim, past any other line', async () => {
  const res = await askShim('t1', REQUEST, { spawnImpl: shimSaying('{"method":"notifications/progress"}', '{"id":"q1","result":{"content":[]}}') });
  assert.deepEqual(await res.json(), { id: 'q1', result: { content: [] } });
});

test('#2315 a shim that ends without an answer, or sends what isn’t JSON, is an error the hook denies on, never silence', async () => {
  await assert.rejects(askShim('t1', REQUEST, { spawnImpl: shimSaying() }), /ended before the person answered/);
  await assert.rejects(askShim('t1', REQUEST, { spawnImpl: shimSaying('{"id":"q2"}') }), /ended before the person answered/);
  await assert.rejects(askShim('t1', REQUEST, { spawnImpl: shimSaying('oops') }), /isn’t JSON/);
});

test('#2315 a turn on this computer asks this Postbox, whatever turn its own environment names', async () => {
  // Ask me asks; in Auto the hook never does (#2502).
  const vars = agyHookVars({ mcpUrl: 'http://127.0.0.1:1/mcp', persona: { permissionMode: 'ask' }, cwd: '/ws', addDirs: [] });
  const asked = /** @type {string[]} */ ([]);
  const call = { conversationId: 'c1234567', stepIdx: 1, cwd: '/ws', toolCall: { name: 'run_command', args: { CommandLine: 'make' } } };
  await runAgyHook(JSON.stringify(call), {
    cwd: '/ws',
    env: { POSTBOX_AGY_TURN: 'the-outer-turn', ...vars },
    fetchImpl: async (url) => {
      asked.push(url);
      throw new Error('asked');
    },
  });
  assert.deepEqual(asked, ['http://127.0.0.1:1/mcp']);
});
