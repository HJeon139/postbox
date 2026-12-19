// What a refused Antigravity call says when agy runs without the PreToolUse hook (server/adapters/agy-refusals.mjs),
// and the confirmation gate that decides whether --dangerously-skip-permissions may be passed (#370).

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { makeReadOnly } from '../server/adapters/agy-plugin.mjs';
import { refusalFollowUp, refusalOf } from '../server/adapters/agy-refusals.mjs';
import { AntigravityCliAdapter, agyArgs, createAgyMapper, modeArgs, PLUGIN_DIR } from '../server/adapters/antigravity-cli.mjs';
import { CARD_WAIT_MS } from '../server/permission-cards.mjs';
import { HOOK_SCRIPT, HOOK_TIMEOUT_S } from '../server/remote/host/agy-hook.mjs';
import { agyHookCommand, agyHooksJson, agySupportsHooks, confirmAgyHook } from '../server/remote/host/agy-hook-check.mjs';
import { tempDir } from './temp-dirs.mjs';

const fixture = (name) =>
  readFileSync(new URL(`fixtures/antigravity-cli/${name}.jsonl`, import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

/** A recorded turn replayed for a persona in the given mode; returns the steps it reported. */
function replay(name, permissionMode) {
  /** @type {any[]} */
  const activity = [];
  const ctx = {
    persona: { handle: 'gem', model: 'gemini-3.8-flash-high', permissionMode, tools: [] },
    state: {},
    saveState: () => {},
    text: () => {},
    activity: (/** @type {any} */ a) => activity.push(a),
    status: () => {},
    reported: () => {},
  };
  const m = createAgyMapper(ctx, { now: () => 1000 });
  for (const e of fixture(name)) m.push(e);
  return activity;
}

test('#370 each mode’s refusal says what it refuses and that Run everything allows it', () => {
  assert.match(
    refusalOf('ask'),
    /can’t ask you from Postbox, so it was refused\. In Ask me, it refuses every edit and command it would ask about\. Run everything allows it\.$/,
  );
  assert.match(refusalOf('acceptEdits'), /In Accept edits, it refuses every command it would ask about\. Run everything allows it\.$/);
  assert.match(refusalOf('auto'), /In Auto, agy’s own auto mode would have asked you about it, or your account doesn’t offer auto mode\./);
  // A persona from before modes reads as Auto, Postbox’s default.
  assert.equal(refusalOf(undefined), refusalOf('auto'));
});

test('#370 a recorded refusal shows its persona’s mode on the denied step', () => {
  // Refused with the step marked (agy 1.4.5), for a persona in Ask me.
  assert.match(replay('refused', 'ask').at(-1).detail, /In Ask me,/);
  // Recorded with --mode auto on an account without it: only the result’s denied_actions said it was refused.
  const auto = replay('auto-unavailable', 'auto').find((a) => a.state === 'denied');
  assert.match(auto.detail, /In Auto, .* or your account doesn’t offer auto mode\. Run everything allows it\.$/);
});

test('#370 the follow-up asks the agent to say that Run everything would allow the call', () => {
  assert.match(refusalFollowUp('Ran ls -la'), /that your permission mode in Postbox didn’t allow it, and that Run everything would/);
});

test('Run everything with Web off installs the hook, and with nothing off it doesn’t', async () => {
  const off = await runDeliverTurn('bypass', { version: '1.4.7' });
  assert.equal(off.hasHooks, true);
  assert.equal(off.env.POSTBOX_AGY_MODE, 'bypass');
  assert.ok(off.args.includes('--dangerously-skip-permissions'));
  assert.match(off.rules, /Postbox’s permission hook refuses running commands; fetching web pages or searching the web; publishing/);
  const on = await runDeliverTurn('bypass', { version: '1.4.7' }, { tools: ['shell', 'web.fetch'], canPublish: true });
  assert.equal(on.hasHooks, false);
});

test('Run everything with Web on starts without the hook where it can’t run, and the agent is told what’s off', async () => {
  const on = { tools: ['shell', 'web.fetch'] };
  const held = await runDeliverTurn('bypass', { version: '1.4.7' }, on);
  assert.equal(held.hasHooks, true);
  assert.match(held.rules, /Postbox’s permission hook refuses publishing/);
  for (const o of [{ version: '1.4.5' }, { version: '1.4.7', hookScript: '/nonexistent/agy-hook.mjs' }]) {
    const told = await runDeliverTurn('bypass', o, on);
    assert.ok(told.args.includes('--dangerously-skip-permissions'));
    assert.equal(told.hasHooks, false, 'one that didn’t check out would run without what it decides by');
    assert.match(told.rules, /publishing or posting anything outside Postbox.* Antigravity can’t enforce that/);
  }
});

test('Run everything with Web off requires an available Antigravity hook', async () => {
  await assert.rejects(runDeliverTurn('bypass', { version: '1.4.5' }), /couldn’t start its permission hook/);
  await assert.rejects(runDeliverTurn('bypass', { version: '1.4.7', hookScript: '/nonexistent/agy-hook.mjs' }), /couldn’t start its permission hook/);
  // This Node runs the hook (agyHookCommand), so neither its executable bit nor its #! line matters.
  const script = join(tempDir('pb-agy-nonexecutable-'), 'hook.mjs');
  writeFileSync(script, '#!/nonexistent/node\n', { mode: 0o600 });
  const turn = await runDeliverTurn('bypass', { version: '1.4.7', hookScript: script });
  assert.ok(turn.args.includes('--dangerously-skip-permissions'));
  assert.equal(turn.hooks.postbox.PreToolUse[0].hooks[0].command, `${process.execPath} ${script}`);
});

test('#370 condition 1: --dangerously-skip-permissions is passed for ask and acceptEdits only when the hook is confirmed, and never for auto', async () => {
  assert.equal(HOOK_TIMEOUT_S, Math.ceil(CARD_WAIT_MS / 1000) + 60);
  for (const v of ['1.4.7', '1.4.8', '1.5.0', '2.0.0']) assert.equal(agySupportsHooks(v), true, v);
  for (const v of ['1.4.6', '1.4.5', '1.4.4', '1.3.9', '0.9.0', 'unknown', null, undefined, '']) assert.equal(agySupportsHooks(v), false, String(v));
  assert.equal(
    agyHookCommand('/opt/postbox/server/remote/host/agy-hook.mjs', '/usr/local/bin/node'),
    '/usr/local/bin/node /opt/postbox/server/remote/host/agy-hook.mjs',
  );
  // A path with a space or another shell character is quoted for agy’s /bin/sh -c, not given up on (PR #1515’s second
  // review: a Node path with a space lost the hook in every mode).
  assert.equal(agyHookCommand('/opt/agy-hook.mjs', '/Program Files/node'), `'/Program Files/node' /opt/agy-hook.mjs`);
  assert.equal(agyHookCommand('/path with spaces/agy-hook.mjs', '/n'), `/n '/path with spaces/agy-hook.mjs'`);
  assert.equal(agyHookCommand(`/it's/$var/"q"/hook.mjs`, '/n'), `/n '/it'\\''s/$var/"q"/hook.mjs'`);
  for (const bad of ['relative/hook.mjs', '', '/line\nbreak/hook.mjs']) assert.equal(agyHookCommand(bad, '/n'), null, JSON.stringify(bad));
  assert.deepEqual(modeArgs({ permissionMode: 'ask' }), []);
  assert.deepEqual(modeArgs({ permissionMode: 'auto' }), ['--mode', 'auto']);
  assert.deepEqual(modeArgs({ permissionMode: 'acceptEdits' }), ['--mode', 'accept-edits']);
  assert.deepEqual(modeArgs({ permissionMode: 'bypass' }), ['--dangerously-skip-permissions']);
  // Auto is agy’s own --mode auto, with the hook too (#2502).
  assert.deepEqual(modeArgs({ permissionMode: 'auto' }, { hookConfirmed: true }), ['--mode', 'auto']);
  for (const m of ['ask', 'acceptEdits', 'bypass']) {
    assert.deepEqual(modeArgs({ permissionMode: m }, { hookConfirmed: true }), ['--dangerously-skip-permissions']);
    const args = agyArgs({ persona: { permissionMode: m }, model: 'gemini-3.8-flash-high', effort: null, prompt: 'hi', hookConfirmed: true });
    assert.ok(args.includes('--dangerously-skip-permissions'), m);
  }
  const yes = async () => true;
  const dir = tempDir('pb-agy-confirm-');
  writeFileSync(join(dir, 'hooks.json'), `${JSON.stringify(agyHooksJson(agyHookCommand(HOOK_SCRIPT), HOOK_TIMEOUT_S), null, 2)}\n`);
  assert.equal(await confirmAgyHook({ version: '1.4.7', pluginDir: dir, probe: yes }), true);
  assert.equal(await confirmAgyHook({ version: '1.4.4', pluginDir: dir, probe: yes }), false);
  assert.equal(await confirmAgyHook({ version: '1.4.7', pluginDir: dir, script: join(dir, 'missing.mjs'), probe: yes }), false);
  assert.equal(await confirmAgyHook({ version: '1.4.7', pluginDir: dir, script: '/bad path/hook.mjs', probe: yes }), false);
  writeFileSync(join(dir, 'hooks.json'), '{}');
  assert.equal(await confirmAgyHook({ version: '1.4.7', pluginDir: dir, probe: yes }), false);
});

async function runDeliverTurn(permissionMode, opts = {}, personaExtra = {}) {
  const root = tempDir('pb-agy-turn-');
  /** @type {any[]} */
  const seen = [];
  const spawnImpl = (_bin, args, spOpts) => {
    const hooksFile = join(spOpts.cwd, PLUGIN_DIR, 'hooks.json');
    seen.push({
      args,
      env: spOpts.env,
      hasHooks: existsSync(hooksFile),
      hooks: existsSync(hooksFile) ? JSON.parse(readFileSync(hooksFile, 'utf8')) : null,
      hooksMode: existsSync(hooksFile) ? statSync(hooksFile).mode & 0o777 : null,
      rules: readFileSync(join(spOpts.cwd, PLUGIN_DIR, 'rules', 'AGENTS.md'), 'utf8'),
    });
    const child = new EventEmitter();
    Object.assign(child, { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => {} });
    setImmediate(() => {
      for (const e of fixture('first')) child.stdout.write(`${JSON.stringify(e)}\n`);
      child.stdout.end();
      child.stderr.end();
      setImmediate(() => child.emit('close', 0));
    });
    return child;
  };
  const adapter = new AntigravityCliAdapter({
    workRoot: join(root, 'work'),
    settingsFile: join(root, 'settings.json'),
    spawnImpl: /** @type {any} */ (spawnImpl),
    env: {},
    // The hook isn’t run here (tests/guard.mjs): a process test runs the real one (tests/process/agy-hook-command.test.mjs).
    hookProbe: async () => true,
    ...opts,
  });
  const abort = new AbortController();
  const persona = { handle: 'gem', model: 'gemini-3.8-flash-high', permissionMode, tools: [], ...personaExtra };
  const nop = () => {};
  const ctx = {
    signal: abort.signal,
    mcpUrl: 'http://127.0.0.1:4280/mcp?session=se_1&token=t1',
    persona,
    project: null,
    handles: ['gem'],
    state: {},
    saveState: nop,
    pathOf: () => null,
    text: nop,
    activity: nop,
    status: nop,
    reported: nop,
  };
  await adapter.deliver({}, { kind: 'user', text: 'hi' }, ctx);
  return seen[0];
}

// #416: these two variables carry the persona’s tools and “Can publish” to the
// hook (agy-auto.mjs’s personaOf), and only tests that set them by hand covered them.
test('#416 the adapter hands the hook the persona’s tools and whether it may publish', async () => {
  const may = await runDeliverTurn('auto', { version: '1.4.7' }, { tools: ['shell', 'web.fetch'], canPublish: true });
  assert.equal(may.env.POSTBOX_AGY_TOOLS, JSON.stringify(['shell', 'web.fetch']));
  assert.equal(may.env.POSTBOX_AGY_PUBLISH, '1');
  const mayNot = await runDeliverTurn('auto', { version: '1.4.7' }, { tools: [], canPublish: false });
  assert.equal(mayNot.env.POSTBOX_AGY_TOOLS, '[]');
  assert.equal(mayNot.env.POSTBOX_AGY_PUBLISH, '', 'one that can’t publish is refused publishing tools');
});

test('#370 condition 1: AntigravityCliAdapter writes read-only hooks.json and falls back to mode flags when unconfirmed', async () => {
  const confirmed = await runDeliverTurn('auto', { version: '1.4.7' });
  assert.equal(confirmed.hasHooks, true);
  assert.equal(confirmed.hooksMode, 0o444, 'hooks.json is read-only during the turn');
  // In Auto agy’s own auto mode decides, and the hook holds what Postbox owns (#2502).
  assert.ok(!confirmed.args.includes('--dangerously-skip-permissions'));
  assert.deepEqual(confirmed.args.slice(confirmed.args.indexOf('--mode'), confirmed.args.indexOf('--mode') + 2), ['--mode', 'auto']);
  assert.equal(confirmed.env.POSTBOX_AGY_MODE, 'auto');
  assert.equal(confirmed.env.POSTBOX_MCP_URL, 'http://127.0.0.1:4280/mcp?session=se_1&token=t1');
  assert.match(confirmed.rules, /Antigravity’s own Auto mode decides each tool call/, 'the rules say agy’s Auto decides');

  const defaultVer = await runDeliverTurn('auto');
  assert.equal(defaultVer.hasHooks, false, 'unknown default version (null) means no hook');
  assert.ok(!defaultVer.args.includes('--dangerously-skip-permissions'));
  assert.deepEqual(defaultVer.args.slice(defaultVer.args.indexOf('--mode'), defaultVer.args.indexOf('--mode') + 2), ['--mode', 'auto']);

  const oldVer = await runDeliverTurn('auto', { version: '1.4.5' });
  assert.equal(oldVer.hasHooks, false);
  assert.ok(!oldVer.args.includes('--dangerously-skip-permissions'));
  assert.deepEqual(oldVer.args.slice(oldVer.args.indexOf('--mode'), oldVer.args.indexOf('--mode') + 2), ['--mode', 'auto']);

  const missingScript = await runDeliverTurn('acceptEdits', { version: '1.4.7', hookScript: '/nonexistent/agy-hook.mjs' });
  assert.ok(!missingScript.args.includes('--dangerously-skip-permissions'));
  // With no hook to ask, the rules say calls are refused, not that a card will come.
  assert.match(missingScript.rules, /## Refused tool calls/);
  assert.doesNotMatch(missingScript.rules, /## Calls that need approval/);
  assert.deepEqual(missingScript.args.slice(missingScript.args.indexOf('--mode'), missingScript.args.indexOf('--mode') + 2), ['--mode', 'accept-edits']);
});

test('#2502 Auto doesn’t have the hook write a command’s group down, which agy’s own review would judge; Run everything does', async () => {
  const auto = await runDeliverTurn('auto', { version: '1.4.7' });
  assert.equal(auto.env.POSTBOX_AGY_GROUPS, undefined);
  const bypass = await runDeliverTurn('bypass', { version: '1.4.7' });
  assert.ok(bypass.env.POSTBOX_AGY_GROUPS);
});

test('#730: hooks.json is read-only at mode 0o444 whatever the umask', async () => {
  for (const mask of [0o022, 0o077]) {
    const old = process.umask(mask);
    try {
      const turn = await runDeliverTurn('auto', { version: '1.4.7' });
      assert.equal(turn.hooksMode, 0o444, `umask ${mask.toString(8).padStart(3, '0')}`);
    } finally {
      process.umask(old);
    }
  }
});

test('#730: a filesystem that refuses chmod leaves hooks.json as written, and the turn still starts', async () => {
  const refuse = async () => {
    throw Object.assign(new Error('chmod refused'), { code: 'EPERM' });
  };
  assert.equal(await makeReadOnly('/no/such/hooks.json', refuse), false);
  assert.equal(await makeReadOnly('/no/such/hooks.json', async () => {}), true);
});
