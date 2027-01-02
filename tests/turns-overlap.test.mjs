// #1975, slice 2: two agents in one project run their turns at the same time, on every backend, with no turn held
// for another’s. Each backend’s CLI is a held fake: it starts and says nothing until the test lets it end, so a second
// turn that starts while the first is held is one that didn’t wait.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AntigravityCliAdapter, PLUGIN_DIR } from '../server/adapters/antigravity-cli.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { KiroCliAdapter } from '../server/adapters/kiro-cli.mjs';
import { tempDir } from './temp-dirs.mjs';

/**
 * A CLI that starts, says nothing, and exits with 1 once `end` is called: each start is kept in `started`, with its
 * folder and, for agy, the MCP URL in the plugin it found there.
 */
function heldCli() {
  /** @type {{ cwd: string, mcp: string | null }[]} */
  const started = [];
  /** @type {EventEmitter[]} */
  const children = [];
  const spawnImpl = (/** @type {string} */ _bin, /** @type {string[]} */ _args, /** @type {any} */ opts) => {
    const config = join(opts.cwd, PLUGIN_DIR, 'mcp_config.json');
    started.push({ cwd: opts.cwd, mcp: existsSync(config) ? JSON.parse(readFileSync(config, 'utf8')).mcpServers.postbox.serverUrl : null });
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      stdin: new PassThrough(),
      pid: undefined,
      kill: () => true,
    });
    children.push(child);
    return child;
  };
  const end = () => {
    for (const c of children.splice(0)) {
      /** @type {any} */ (c).stdout.end();
      /** @type {any} */ (c).stderr.end();
      setImmediate(() => c.emit('close', 1));
    }
  };
  return { spawnImpl, started, end };
}

/** A turn’s context for `handle` in `project`, with its own conversation’s MCP URL. @param {string} handle @param {any} project @param {any} [persona] */
function ctxFor(handle, project, persona = {}) {
  const abort = new AbortController();
  return {
    abort,
    signal: abort.signal,
    mcpUrl: `http://127.0.0.1:4280/mcp?session=se_${handle}`,
    persona: { id: `pe_${handle}`, handle, permissionMode: 'ask', tools: [], description: '', instructions: '', ...persona },
    project,
    handles: ['one', 'two'],
    state: {},
    saveState: () => {},
    pathOf: () => null,
    text: () => {},
    activity: () => {},
    status: () => {},
    reported: () => {},
    compaction: () => {},
    denied: () => {},
  };
}

/** Resolves once `ok()` holds, or fails naming what it waited for, as `what()` says then. @param {() => boolean} ok @param {() => string} what */
async function until(ok, what, ms = 20_000) {
  for (const stop = Date.now() + ms; !ok(); ) {
    if (Date.now() > stop) throw new Error(`Timed out waiting for ${what()}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });

/**
 * git as it answers for a repository at `top` with a commit: a worktree add makes its folder, and every other command
 * (the turn’s commit) fails, which only leaves the turn uncommitted, as the server log says. @param {string} top
 */
const fakeGit = (top) => async (/** @type {string} */ _cwd, /** @type {string[]} */ given) => {
  const args = given[0] === '-c' ? given.slice(2) : given;
  if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return ok(`${top}\n\n`);
  if (args[0] === 'rev-parse' && args.at(-1) === 'HEAD') return ok('abc\n');
  if (args[0] === 'worktree' && args[1] === 'add') {
    const dir = args[2] === '-b' ? args[4] : args[2];
    mkdirSync(`${dir}.record`, { recursive: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '.git'), `gitdir: ${dir}.record\n`);
    return ok();
  }
  return { code: 1, stdout: '', stderr: 'not in this fake' };
};

/** A project with a folder, in a data folder of its own. */
function projectRig() {
  const data = tempDir('pb-overlap-');
  const project = { id: 'pr_Overlap1', folder: join(data, 'project') };
  mkdirSync(project.folder, { recursive: true });
  return { data, workRoot: join(data, 'workspaces'), project };
}

/** Each backend’s adapter, over the held CLI. */
const BACKENDS = {
  'claude-code': (/** @type {any} */ r, /** @type {any} */ cli) => new ClaudeCodeAdapter({ bin: 'claude', workRoot: r.workRoot, spawnImpl: cli.spawnImpl }),
  codex: (/** @type {any} */ r, /** @type {any} */ cli) => new CodexAdapter({ bin: 'codex', workRoot: r.workRoot, spawnImpl: cli.spawnImpl }),
  'kiro-cli': (/** @type {any} */ r, /** @type {any} */ cli) =>
    new KiroCliAdapter({ bin: 'kiro-cli', workRoot: r.workRoot, isolatedHome: join(r.data, 'kiro-home'), spawnImpl: cli.spawnImpl, env: {} }),
  'antigravity-cli': (/** @type {any} */ r, /** @type {any} */ cli) =>
    new AntigravityCliAdapter({
      bin: 'agy',
      workRoot: r.workRoot,
      settingsFile: join(r.data, 'agy-settings.json'),
      spawnImpl: cli.spawnImpl,
      env: {},
      git: fakeGit(r.project.folder),
    }),
};

/**
 * Starts a turn for each of `ctxs` on one adapter, and waits until all their CLIs have started while none has ended.
 * Then lets them all end. @param {any} adapter @param {any[]} ctxs @param {ReturnType<typeof heldCli>} cli
 */
async function startTogether(adapter, ctxs, cli) {
  const turns = ctxs.map((ctx) => adapter.deliver({}, { kind: 'user', text: 'Go.' }, ctx).catch(() => {}));
  try {
    await until(
      () => cli.started.length === ctxs.length,
      () => `${ctxs.length} CLIs running at once (${cli.started.length} started)`,
    );
  } finally {
    cli.end();
    // A turn that waited starts once the first ends: let it end too.
    await until(
      () => cli.started.length === ctxs.length,
      () => 'every turn to start',
    ).catch(() => {});
    cli.end();
    await Promise.all(turns);
  }
}

for (const [backend, make] of Object.entries(BACKENDS))
  test(`#1975 two ${backend} agents in one project run their turns at the same time`, async () => {
    const r = projectRig();
    const cli = heldCli();
    const adapter = make(r, cli);
    await startTogether(adapter, [ctxFor('one', r.project), ctxFor('two', r.project)], cli);
    assert.equal(cli.started.length, 2);
  });

test('#1975 two Antigravity agents in one project each start in their own worktree, with their own conversation’s plugin', async () => {
  const r = projectRig();
  const cli = heldCli();
  const adapter = BACKENDS['antigravity-cli'](r, cli);
  const [one, two] = [ctxFor('one', r.project), ctxFor('two', r.project)];
  await startTogether(adapter, [one, two], cli);
  const by = Object.fromEntries(cli.started.map((s) => [s.mcp, s.cwd]));
  assert.notEqual(by[one.mcpUrl], undefined, 'one’s agy found its own plugin');
  assert.notEqual(by[two.mcpUrl], undefined, 'two’s agy found its own plugin');
  assert.notEqual(by[one.mcpUrl], by[two.mcpUrl], 'in folders of their own');
});

/** The MCP URL in the plugin in `folder` now, or null with none there. @param {string} folder */
const pluginUrl = (folder) => {
  const config = join(folder, PLUGIN_DIR, 'mcp_config.json');
  return existsSync(config) ? JSON.parse(readFileSync(config, 'utf8')).mcpServers.postbox.serverUrl : null;
};

/**
 * What the folder queue still protects: two turns that start in one folder. Each writes its own conversation’s MCP URL
 * into the plugin there, so the second would point the first’s agy at the second’s conversation, and the first’s
 * cleanup would take the second’s plugin away. So the second starts once the first ends.
 * @param {any[]} ctxs  two turns that start in one folder
 */
async function oneFolderTakesTurns(ctxs) {
  const r = projectRig();
  const cli = heldCli();
  const adapter = BACKENDS['antigravity-cli'](r, cli);
  const [first, second] = ctxs(r);
  /** @type {string[]} */
  const steps = [];
  const waiting = 'Waiting for another Antigravity turn in this folder';
  second.status = (/** @type {any} */ s) => steps.push(s.currentStep);
  const a = adapter.deliver({}, { kind: 'user', text: 'Go.' }, first).catch(() => {});
  await until(
    () => cli.started.length === 1,
    () => 'the first turn’s agy',
  );
  const folder = cli.started[0].cwd;
  const b = adapter.deliver({}, { kind: 'user', text: 'Go.' }, second).catch(() => {});
  await new Promise((done) => setTimeout(done, 50));
  try {
    assert.equal(pluginUrl(folder), first.mcpUrl, 'the first agy’s plugin still names its own conversation');
    assert.equal(cli.started.length, 1, 'the second turn’s agy waits for the first’s');
    assert.deepEqual(steps, [waiting], 'and its turn says so');
    cli.end();
    await until(
      () => cli.started.length === 2,
      () => 'the second turn’s agy, once the first ended',
    );
    assert.equal(cli.started[1].cwd, folder);
    assert.equal(cli.started[1].mcp, second.mcpUrl, 'it starts with its own conversation’s plugin');
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(pluginUrl(folder), second.mcpUrl, 'and the first turn’s cleanup left it there');
  } finally {
    cli.end();
    await new Promise((done) => setTimeout(done, 20));
    cli.end();
    await Promise.all([a, b]);
  }
}

test('#1975 one Antigravity agent’s turns in two conversations still take turns in its one worktree', () =>
  oneFolderTakesTurns((/** @type {any} */ r) => [
    { ...ctxFor('one', r.project), mcpUrl: 'http://127.0.0.1:4280/mcp?session=se_first' },
    { ...ctxFor('one', r.project), mcpUrl: 'http://127.0.0.1:4280/mcp?session=se_second' },
  ]));

test('#1975 two Antigravity agents whose personas name one folder still take turns there', () =>
  oneFolderTakesTurns((/** @type {any} */ r) => {
    const folder = join(r.data, 'shared');
    mkdirSync(folder, { recursive: true });
    return [ctxFor('one', r.project, { folder }), ctxFor('two', r.project, { folder })];
  }));
