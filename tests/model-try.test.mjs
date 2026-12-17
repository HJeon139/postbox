// The Model field’s “Try it” (#1977, server/model-try.mjs): one short turn of the backend’s own CLI with the model, read
// as a turn is. Each CLI’s stream is recorded, from a turn that answered and one that failed before its first step, and
// the host is tests/fake-daemon.mjs, which refuses what the real daemon would. No model runs here.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { registerBackends } from '../server/backends.mjs';
import { ModelRuns } from '../server/model-runs.mjs';
import { ModelTries } from '../server/model-try.mjs';
import { fakeAppServer } from './codex-fixture.mjs';
import { createFakeDaemon } from './fake-daemon.mjs';
import { fakeHosts, until } from './remote-turns-helpers.mjs';
import { tempDir } from './temp-dirs.mjs';

const recorded = (/** @type {string} */ path) =>
  readFileSync(new URL(`./fixtures/${path}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n');

/**
 * A spawn whose CLI prints lines and exits with code, keeping what it was started with. hold: it prints nothing and
 * runs until it’s stopped, and takes a moment to go, as a real one does.
 * @param {string[]} lines @param {{ code?: number, stderr?: string, hold?: boolean, fails?: Error }} [how]
 */
function cli(lines, { code = 0, stderr = '', hold = false, fails } = {}) {
  /** @type {any[]} */
  const runs = [];
  const spawn = (/** @type {string} */ _bin, /** @type {string[]} */ args, /** @type {any} */ options) => {
    const child = /** @type {any} */ (new EventEmitter());
    Object.assign(child, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    const run = { args, cwd: options.cwd, stdin: '', stopped: 0, gone: false, agent: agentOf(args, options) };
    runs.push(run);
    child.stdin.on('data', (/** @type {Buffer} */ d) => {
      run.stdin += d;
    });
    const end = (/** @type {number | null} */ c) => {
      child.stdout.end();
      child.stderr.end();
      setImmediate(() => {
        run.gone = true;
        child.emit('close', c);
      });
    };
    child.kill = () => {
      if (!run.stopped++) setTimeout(end, 20, null);
      return true;
    };
    setImmediate(() => {
      if (fails) return child.emit('error', fails);
      if (hold) return;
      child.stderr.write(stderr);
      for (const l of lines) child.stdout.write(`${l}\n`);
      end(code);
    });
    return child;
  };
  return { spawn, runs };
}

/** The Kiro agent file a run names, as it is while the run goes on. @param {string[]} args @param {any} options */
function agentOf(args, options) {
  const name = args.includes('--agent') ? args[args.indexOf('--agent') + 1] : null;
  return name && JSON.parse(readFileSync(join(options.env.KIRO_HOME, 'agents', `${name}.json`), 'utf8'));
}

/**
 * The real backends as Postbox registers them, with one’s CLI a fake, and the record its tries are kept in.
 * @param {string} backend @param {any} spawn @param {{ hosts?: any, timeoutMs?: number, closeMs?: number, reasons?: boolean }} [o]
 */
async function trying(backend, spawn, { hosts, timeoutMs = 5000, closeMs, reasons } = {}) {
  const dataDir = tempDir('pb-model-try-');
  const adapters = new AdapterRegistry();
  const here = async () => '9.9.9';
  await registerBackends(adapters, { dataDir, demo: false, probes: { claude: here, kiro: here, agy: here, codex: here } });
  const kiroHome = join(dataDir, 'kiro');
  Object.assign(adapters.get(backend), { spawn, env: { KIRO_HOME: kiroHome }, list: async () => [] });
  const runs = new ModelRuns({ file: join(dataDir, 'model-runs.json'), now: () => 7, reasons });
  const tries = new ModelTries({ adapters, runs, dataDir, hosts, hostName: () => 'build-box', timeoutMs, closeMs });
  return { tries, runs, dataDir, kiroHome };
}

/** The argument after a flag. @param {string[]} args @param {string} flag */
const after = (args, flag) => args[args.indexOf(flag) + 1];

test('Claude Code answers a try with the model, the message and nothing else: no tools, no server, no hooks, no saved session', async () => {
  const { spawn, runs: started } = cli(recorded('claude-code/block'));
  const { tries, runs, dataDir } = await trying('claude-code', spawn);
  const r = await tries.try('claude-code', null, 'us.anthropic.claude-sonnet-4-6[1m]');
  assert.deepEqual(r, { ended: 'answered', ran: { 'us.anthropic.claude-sonnet-4-6[1m]': { ended: 'answered', at: 7 } } });
  assert.deepEqual(runs.of('claude-code'), r.ran, 'kept as a turn’s end is');
  const [{ args, stdin, cwd }] = started;
  assert.equal(after(args, '--model'), 'us.anthropic.claude-sonnet-4-6[1m]');
  assert.equal(after(args, '--max-turns'), '1');
  for (const flag of ['--tools=', '--strict-mcp-config', '--no-session-persistence']) assert.ok(args.includes(flag), flag);
  assert.equal(JSON.parse(after(args, '--settings')).disableAllHooks, true);
  assert.equal(after(args, '--setting-sources'), 'user,project,local', 'the person’s settings can name the provider');
  assert.equal(stdin, 'Reply with the word OK.');
  assert.equal(cwd, join(dataDir, 'model-try'));
});

test('a model Claude Code refuses is kept as failed, with its words', async () => {
  const { spawn } = cli(recorded('claude-code/resume-missing'), { code: 1 });
  const { tries } = await trying('claude-code', spawn);
  const r = await tries.try('claude-code', null, 'm-1');
  assert.equal(r.ended, 'failed');
  assert.match(String(r.why), /^Claude Code hit an error while running the turn: /);
  assert.deepEqual(r.ran, { 'm-1': { ended: 'failed', at: 7, why: r.why } });
});

test('an end that says nothing of the model is unclear, says why, and leaves what was kept as it was', async () => {
  const lost = cli(recorded('claude-code/connection-failed'), { code: 1 });
  const { tries, runs } = await trying('claude-code', lost.spawn);
  runs.record('claude-code', 'm-1', 'answered');
  const r = await tries.try('claude-code', null, 'm-1');
  assert.equal(r.ended, 'unclear');
  assert.match(String(r.why), /Can't reach the API server/);
  assert.deepEqual(r.ran, { 'm-1': { ended: 'answered', at: 7 } });

  const signedOut = JSON.stringify({
    .../** @type {any} */ (JSON.parse(recorded('claude-code/connection-failed').at(-1) ?? '')),
    api_error: null,
    error: 'authentication_failed',
  });
  const out = await trying('claude-code', cli([signedOut], { code: 1 }).spawn);
  assert.equal((await out.tries.try('claude-code', null, 'm-1')).ended, 'unclear', 'a sign-in that ran out');

  // It had begun to answer, so the model runs, whatever cut it off.
  const cut = await trying('claude-code', cli(recorded('claude-code/block').slice(0, -1), { code: 1 }).spawn);
  assert.deepEqual(await cut.tries.try('claude-code', null, 'm-1').then((x) => [x.ended, x.ran]), ['unclear', {}], 'words said, then a failure');

  const gone = await trying('claude-code', cli([], { fails: new Error('spawn claude ENOENT') }).spawn);
  const never = await gone.tries.try('claude-code', null, 'm-1');
  assert.deepEqual([never.ended, never.why, never.ran], ['unclear', 'Claude Code couldn’t run: spawn claude ENOENT', {}]);
});

test('Kiro tries a model through an agent file with no tools, in its spelling, and the file is gone after', async () => {
  const { spawn, runs: started } = cli(recorded('kiro-cli/first'));
  const { tries, kiroHome } = await trying('kiro-cli', spawn);
  const r = await tries.try('kiro-cli', null, 'claude-sonnet-4-5');
  assert.equal(r.ended, 'answered');
  const [{ args, agent, stdin }] = started;
  assert.equal(after(args, '--model'), 'claude-sonnet-4.5');
  assert.deepEqual([agent.tools, agent.mcpServers, agent.includeMcpJson], [[], {}, false]);
  assert.ok(args.includes('--no-interactive') && stdin === 'Reply with the word OK.');
  assert.deepEqual(readdirSync(join(kiroHome, 'agents')), []);

  const refused = await trying('kiro-cli', cli(recorded('kiro-cli/agent-missing'), { code: 4 }).spawn);
  const failed = await refused.tries.try('kiro-cli', null, 'gpt-5.6');
  assert.equal(failed.ended, 'failed');
  assert.match(String(failed.why), /^Kiro couldn’t run the turn: /);
  assert.deepEqual(readdirSync(join(refused.kiroHome, 'agents')), [], 'also after a failure');
});

test('Antigravity tries a model headless, with no plugin of Postbox’s', async () => {
  const { spawn, runs: started } = cli(recorded('antigravity-cli/first'));
  const { tries, dataDir } = await trying('antigravity-cli', spawn);
  assert.equal((await tries.try('antigravity-cli', null, 'gemini-3.8-flash')).ended, 'answered');
  assert.equal(after(started[0].args, '--model'), 'gemini-3.8-flash');
  assert.equal(after(started[0].args, '--effort'), 'low');
  assert.equal(started[0].args.at(-1), '--print=Reply with the word OK.');
  assert.deepEqual(readdirSync(join(dataDir, 'model-try')), []);

  const refused = await trying('antigravity-cli', cli(recorded('antigravity-cli/bad-model'), { code: 1 }).spawn);
  const r = await refused.tries.try('antigravity-cli', null, 'claude-opus-5-5');
  assert.deepEqual([r.ended, Object.keys(r.ran)], ['failed', ['claude-opus-5-5']]);
  assert.match(String(r.why), /invalid model selection/);
});

test('Codex tries a model in a read-only thread it doesn’t keep, and stops once the turn ends', async () => {
  /** @type {any[]} */
  const seen = [];
  const { tries } = await trying('codex', () => fakeAppServer(seen));
  assert.equal((await tries.try('codex', null, 'gpt-5.6-terra')).ended, 'answered');
  const asked = (/** @type {string} */ method) => seen.find((m) => m.method === method)?.params;
  assert.deepEqual(
    seen.map((m) => m.method),
    ['initialize', 'initialized', 'thread/start', 'turn/start'],
  );
  const { model, ephemeral, sandbox, approvalPolicy } = asked('thread/start');
  assert.deepEqual({ model, ephemeral, sandbox, approvalPolicy }, { model: 'gpt-5.6-terra', ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never' });
  assert.deepEqual(asked('turn/start').input, [{ type: 'text', text: 'Reply with the word OK.' }]);

  seen.length = 0;
  assert.equal((await tries.try('codex', null, 'auto')).ended, 'answered');
  assert.equal('model' in asked('turn/start'), false, 'auto names no model, as a turn doesn’t');

  const refused = await trying('codex', () => fakeAppServer([], { error: 'The model gpt-9 is not supported.' }));
  const r = await refused.tries.try('codex', null, 'gpt-9');
  assert.deepEqual([r.ended, r.why], ['failed', 'Codex turn failed: The model gpt-9 is not supported.']);

  const noThread = await trying('codex', () => fakeAppServer([], { threadError: () => ({ code: -32602, message: 'unknown model gpt-9' }) }));
  assert.equal((await noThread.tries.try('codex', null, 'gpt-9')).why, 'unknown model gpt-9');
});

test('pressed twice, a model is tried once and both presses hear the answer; another model runs beside it', async () => {
  const { spawn, runs: started } = cli(recorded('claude-code/block'));
  const { tries } = await trying('claude-code', spawn);
  const [a, b, other] = await Promise.all([
    tries.try('claude-code', null, 'm-1'),
    tries.try('claude-code', null, 'm-1'),
    tries.try('claude-code', null, 'm-2'),
  ]);
  assert.deepEqual([a.ended, b.ended, other.ended], ['answered', 'answered', 'answered']);
  assert.deepEqual(started.map((r) => after(r.args, '--model')).sort(), ['m-1', 'm-2']);
  await tries.try('claude-code', null, 'm-1');
  assert.equal(started.length, 3, 'a press after the answer runs again');
});

test('a try with no answer in time is stopped and unclear, and one under way stops as Postbox closes', async () => {
  const slow = cli([], { hold: true });
  const { tries } = await trying('claude-code', slow.spawn, { timeoutMs: 200 });
  const r = await tries.try('claude-code', null, 'm-1');
  assert.deepEqual([r.ended, r.ran], ['unclear', {}]);
  assert.match(String(r.why), /^Claude Code didn’t answer within 0 seconds, so Postbox stopped it\.$/);
  await until(() => slow.runs[0]?.stopped, 'the CLI to be stopped');

  const held = cli([], { hold: true });
  const closing = await trying('claude-code', held.spawn);
  const under = closing.tries.try('claude-code', null, 'm-1');
  await until(() => held.runs.length, 'the CLI to start');
  await closing.tries.close();
  assert.equal(held.runs[0].gone, true, 'close waits for it: a CLI still being stopped as Postbox exits would outlive it');
  assert.equal((await under).ended, 'unclear');
});

test('a close waits a bounded time for a try its host can’t stop', async () => {
  const d = createFakeDaemon({ lines: [], autoEnd: false, stopExit: null });
  const { tries } = await trying('claude-code', noLocal, { hosts: fakeHosts(d), closeMs: 30 });
  const under = tries.try('claude-code', 'ho_1', 'm-1');
  await until(() => d.received.some((/** @type {any} */ m) => m.type === 'read'), 'the turn to be read');
  await tries.close();
  assert.equal(d.stops.length, 1);
  assert.equal((await under).ended, 'unclear');
});

test('what can’t be tried is refused before anything starts: no model, one that reads as a flag, a backend not here, the mock', async () => {
  const { spawn, runs: started } = cli([]);
  const { tries } = await trying('claude-code', spawn);
  for (const model of ['', undefined, '--dangerously-skip-permissions', 'x'.repeat(200)])
    await assert.rejects(tries.try('claude-code', null, model), { status: 400, message: /^Type a model’s ID first/ });
  tries.adapters.register({ name: 'mock', capabilities: {} });
  await assert.rejects(tries.try('mock', null, 'mock'), { status: 400 });
  tries.adapters.register(tries.adapters.get('codex'), { here: false });
  await assert.rejects(tries.try('codex', null, 'gpt-9'), { status: 409, message: /isn’t on this computer/ });
  await assert.rejects(tries.try('antigravity-cli', 'ho_1', 'gemini'), { status: 409 });
  assert.equal(started.length, 0);
});

test('hosted, a try says how it ended and never the harness’s words, which reach everyone signed in', async () => {
  const { tries } = await trying('claude-code', cli(recorded('claude-code/resume-missing'), { code: 1 }).spawn, { reasons: false });
  assert.deepEqual(await tries.try('claude-code', null, 'm-1'), { ended: 'failed', ran: { 'm-1': { ended: 'failed', at: 7 } } });
  const lost = await trying('claude-code', cli(recorded('claude-code/connection-failed'), { code: 1 }).spawn, { reasons: false });
  assert.deepEqual(await lost.tries.try('claude-code', null, 'm-1'), { ended: 'unclear', ran: {} });
});

const noLocal = () => assert.fail('a try on a host starts nothing here');

test('on a host, a try is an ordinary turn of its daemon, in a folder of its own, kept for that host alone', async () => {
  const d = createFakeDaemon({ lines: recorded('claude-code/block') });
  const hosts = fakeHosts(d);
  const { tries, runs, dataDir } = await trying('claude-code', noLocal, { hosts });
  const r = await tries.try('claude-code', 'ho_1', 'us.opus');
  assert.equal(r.ended, 'answered');
  assert.deepEqual([Object.keys(runs.of('claude-code', 'ho_1')), runs.of('claude-code')], [['us.opus'], {}]);
  const start = d.received.find((/** @type {any} */ m) => m.type === 'start');
  assert.match(start.folder, /\/postbox-work\/\.model-try$/);
  assert.equal(after(start.argv, '--model'), 'us.opus');
  assert.equal(start.files.find((/** @type {any} */ f) => f.name === 'message.jsonl').text, 'Reply with the word OK.');
  assert.equal(existsSync(join(dataDir, 'model-try')), false);
});

test('on a host, Kiro’s agent file goes with the start, and none is written here', async () => {
  const d = createFakeDaemon({ lines: recorded('kiro-cli/first') });
  const { tries, kiroHome } = await trying('kiro-cli', noLocal, { hosts: fakeHosts(d) });
  assert.equal((await tries.try('kiro-cli', 'ho_1', 'gpt-5.6')).ended, 'answered');
  const start = d.received.find((/** @type {any} */ m) => m.type === 'start');
  assert.deepEqual(JSON.parse(start.agentFile.text).tools, []);
  assert.equal(`${after(start.argv, '--agent')}.json`, start.agentFile.name);
  assert.equal(existsSync(join(kiroHome, 'agents')), false);
});

test('a host that can’t be reached, or whose turn is cut off, says nothing of the model', async () => {
  const away = { need() {}, release() {}, ensureWelcome: async () => Promise.reject(new Error('ssh: connect timed out')) };
  const first = await trying('claude-code', noLocal, { hosts: away });
  const r = await first.tries.try('claude-code', 'ho_1', 'm-1');
  assert.deepEqual([r.ended, r.why, r.ran], ['unclear', 'Postbox couldn’t reach build-box: ssh: connect timed out', {}]);

  const d = createFakeDaemon({ lines: [], autoEnd: false });
  const { tries } = await trying('claude-code', noLocal, { hosts: fakeHosts(d) });
  const cut = tries.try('claude-code', 'ho_1', 'm-1');
  await until(() => d.received.some((/** @type {any} */ m) => m.type === 'read'), 'the turn to be read');
  d.interrupt(d.received.find((/** @type {any} */ m) => m.type === 'start').turn);
  assert.equal((await cut).ended, 'unclear');
});

test('a try on a host with no answer in time stops its turn there', async () => {
  const d = createFakeDaemon({ lines: [], autoEnd: false });
  const { tries } = await trying('claude-code', noLocal, { hosts: fakeHosts(d), timeoutMs: 100 });
  assert.equal((await tries.try('claude-code', 'ho_1', 'm-1')).ended, 'unclear');
  await until(() => d.stops.length, 'the stop to reach the host');
});
