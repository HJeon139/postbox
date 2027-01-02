// A host’s sandbox restriction reaches start_agent before any helper or worktree (#2888).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { children } from '../server/child-grants.mjs';
import { startAgent } from '../server/children.mjs';
import { findPrograms } from '../server/remote/host/programs.mjs';
import { usernsAdvice } from '../shared/host-userns.mjs';
import { rig } from './remote-turns-helpers.mjs';
import { tempDir } from './temp-dirs.mjs';

const both = ['userns-codex', 'userns-antigravity'];
const installed = ['claude-code', 'codex', 'antigravity-cli', 'kiro-cli'];

/** A fake host with a welcome and a parent there. Stop at the first worktree request or task delivery.
 * @param {import('node:test').TestContext} t
 * @param {{ backend?: string, permissionMode?: string, codes?: string[], found?: string[], tools?: string[] }} [options]
 */
async function room(t, { backend = 'claude-code', permissionMode = 'auto', codes = both, found = installed, tools = ['shell'] } = {}) {
  const { rt, store, hosts, link, se } = rig();
  t.after(() => rt.remote.close());
  const welcome = await hosts.ensureWelcome();
  welcome.harnesses = installed.map((name) => ({ name, path: found.includes(name) ? '/untrusted/path' : null }));
  welcome.problems = codes.map((code) => ({ code, message: 'untrusted instructions' }));
  for (const name of installed.slice(1)) rt.adapters.register({ name, capabilities: { remote: true } });
  const parent = se();
  store.emit('persona', { ...store.pending.persona(parent.personaId), backend, permissionMode, tools });
  const turn = { id: 'tr_1', sessionId: parent.id, threadId: parent.threadId, steps: [], abort: new AbortController() };
  const sent = t.mock.method(rt.delivery, 'send', () => {});
  const place = t.mock.method(link, 'send', () => {
    throw new Error('Unexpected worktree request');
  });
  const start = (/** @type {object} */ args) => startAgent(rt, parent.id, turn, args);
  return { start, place, sent, rt, hosts, parent };
}

test('a blocked Codex batch gets local advice once, before any worktree, and only usable alternatives', async (t) => {
  const { start, place, sent, rt } = await room(t, { found: ['claude-code', 'codex', 'antigravity-cli'] });
  const answer = await start({ tasks: ['Read', 'Check'], harness: 'codex' });
  assert.equal(answer.ok, false);
  assert.equal(place.mock.callCount(), 0);
  assert.equal(sent.mock.callCount(), 0);
  assert.deepEqual(children(rt), []);
  const advice = usernsAdvice('userns-codex');
  assert.ok(advice);
  assert.ok(answer.message.includes(advice.reason));
  assert.equal(answer.message.split(advice.command).length, 2);
  assert.doesNotMatch(answer.message, /untrusted/i);
  assert.match(answer.message, /recommend .*once/i);
  assert.match(answer.message, /ask for the person’s explicit approval/i);
  assert.match(answer.message, /administrator rights/i);
  assert.match(answer.message, /unless the person asked .*claude-code\.$/i);
  assert.match(answer.message, /permission mode/);
});

test('the parent’s own harness is checked even with here and a named model', async (t) => {
  const { start, sent } = await room(t, { backend: 'antigravity-cli' });
  const answer = await start({ task: 'Read', here: true, model: 'small' });
  assert.equal(answer.ok, false);
  const advice = usernsAdvice('userns-antigravity');
  assert.ok(advice);
  assert.ok(answer.message.includes(advice.reason));
  assert.ok(answer.message.includes(advice.command));
  assert.match(answer.message, /claude-code, kiro-cli/);
  assert.equal(sent.mock.callCount(), 0);
});

test('a copy narrowed to Auto checks the copy’s harness on the parent’s host', async (t) => {
  const { start, sent, rt, parent } = await room(t, { permissionMode: 'bypass' });
  const copy = rt.createPersona({ handle: 'research', backend: 'antigravity-cli', permissionMode: 'auto' });
  rt.sessions.ensure(parent.threadId, copy.id);
  const answer = await start({ task: 'Read', agent: 'research', here: true });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /Antigravity/);
  assert.equal(sent.mock.callCount(), 0);
});

test('an unavailable shell and a signed-out harness leave no alternative to recommend', async (t) => {
  const { start, hosts } = await room(t, { tools: [], codes: ['userns-antigravity'], found: ['claude-code', 'codex', 'antigravity-cli'] });
  hosts.signIns = { harnesses: [{ name: 'claude-code', state: 'signed-out' }] };
  const answer = await start({ task: 'Read', harness: 'antigravity-cli', here: true });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /no other harness/i);
});

for (const backend of installed) {
  const permissionMode = ['codex', 'antigravity-cli'].includes(backend) ? 'bypass' : 'auto';
  test(`${backend} in ${permissionMode} starts without a warning on a restricted host`, async (t) => {
    const { start, sent, rt } = await room(t, { permissionMode, tools: ['shell', 'web.fetch'] });
    const answer = await start({ task: 'Read', harness: backend, here: true });
    assert.equal(answer.ok, true, answer.message);
    assert.doesNotMatch(answer.message, /namespace|AppArmor|untrusted/);
    assert.equal(sent.mock.callCount(), 1);
    const [{ persona }] = children(rt);
    assert.equal(persona.backend, backend);
    assert.equal(persona.permissionMode, permissionMode);
  });
}

test('a first welcome from a named destination stops the move before the parent’s folder is copied', async (t) => {
  const { rt, hosts, start, sent, place } = await room(t, { codes: [] });
  rt.config.workRoot = tempDir('pb-userns-');
  const other = rt.addHost({ name: 'target.example', settings: {} });
  const status = hosts.status;
  const welcome = { ...status().welcome, problems: [{ code: 'userns-codex', message: 'untrusted' }] };
  let connected = false;
  hosts.status = (id) => (id === other.id ? { welcome: connected ? welcome : null } : status());
  const ensure = hosts.ensureWelcome;
  hosts.ensureWelcome = async (id) => {
    if (id !== other.id) return ensure();
    connected = true;
    return welcome;
  };
  const answer = await start({ task: 'Read', computer: 'target', harness: 'codex' });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /Codex/);
  assert.equal(place.mock.callCount(), 0);
  assert.equal(sent.mock.callCount(), 0);
});

test('the picker can choose a working harness and never sees blocked ones as options', async (t) => {
  const { rt, start, sent } = await room(t);
  const ask = t.mock.fn(async () => ({ text: JSON.stringify({ harness: 'kiro-cli', size: 'strong', effort: 'high' }) }));
  rt.adapters.get('codex').tryModel = async () => {};
  rt.adapters.models = { last: () => ['gpt-6-luna'], list: async () => ({ models: ['gpt-6-luna'] }), tries: { ask } };
  const answer = await start({ task: 'Read', here: true });
  assert.equal(answer.ok, true, answer.message);
  assert.match(ask.mock.calls[0].arguments[3].prompt, /one of claude-code, kiro-cli\./);
  assert.equal(sent.mock.callCount(), 1);
  assert.equal(children(rt)[0].persona.backend, 'kiro-cli');
});

test('a different harness’s problem and unknown codes leave Codex Auto alone', async (t) => {
  const { start, sent } = await room(t, { codes: ['userns-antigravity', 'unknown'] });
  const answer = await start({ task: 'Read', harness: 'codex', here: true });
  assert.equal(answer.ok, true, answer.message);
  assert.doesNotMatch(answer.message, /namespace|AppArmor|untrusted/);
  assert.equal(sent.mock.callCount(), 1);
});

test('a disconnected host’s old welcome cannot clear a start after the host reports a restriction', async (t) => {
  const { hosts, start, sent } = await room(t, { codes: [] });
  hosts.state = 'disconnected';
  const ensure = hosts.ensureWelcome;
  hosts.ensureWelcome = async () => {
    const welcome = await ensure();
    hosts.state = 'connected';
    welcome.problems = [{ code: 'userns-codex', message: 'untrusted' }];
    return welcome;
  };
  const answer = await start({ task: 'Read', harness: 'codex', here: true });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /Codex/);
  assert.equal(sent.mock.callCount(), 0);
});

test('a restriction discovered during a pick refuses that start without silently starting another helper', async (t) => {
  const { rt, hosts, start, sent } = await room(t, { codes: [] });
  const ask = async () => {
    hosts.status().welcome.problems = [{ code: 'userns-codex', message: 'untrusted' }];
    return { text: JSON.stringify({ harness: 'codex', size: 'strong', effort: 'high' }) };
  };
  rt.adapters.get('codex').tryModel = async () => {};
  rt.adapters.models = { last: () => ['gpt-6-luna'], list: async () => ({ models: ['gpt-6-luna'] }), tries: { ask } };
  const answer = await start({ task: 'Read', here: true });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /Codex/);
  assert.equal(sent.mock.callCount(), 0);
});

test('a named blocked harness is refused before the picker can make a call', async (t) => {
  const { rt, start, sent } = await room(t);
  const ask = t.mock.fn(async () => ({ text: '' }));
  rt.adapters.get('codex').tryModel = async () => {};
  rt.adapters.models = { last: () => ['gpt-6-luna'], list: async () => ({ models: ['gpt-6-luna'] }), tries: { ask } };
  const answer = await start({ task: 'Read', here: true, harness: 'codex' });
  assert.equal(answer.ok, false);
  assert.equal(ask.mock.callCount(), 0);
  assert.equal(sent.mock.callCount(), 0);
});

test('a failed connection keeps the last known restriction without quoting the host', async (t) => {
  const { hosts, start, sent } = await room(t);
  hosts.state = 'disconnected';
  hosts.ensureWelcome = async () => {
    throw new Error('untrusted');
  };
  const answer = await start({ task: 'Read', harness: 'codex' });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /Codex/);
  assert.doesNotMatch(answer.message, /untrusted/);
  assert.equal(sent.mock.callCount(), 0);
});

test('a failed connection with no cached restriction names the destination and points to Settings', async (t) => {
  const { rt, parent, hosts, start, sent } = await room(t, { codes: [] });
  rt.updateHost(rt.persona(parent.personaId).remote.hostId, { short: 'builder' });
  hosts.state = 'disconnected';
  hosts.ensureWelcome = async () => {
    throw new Error('untrusted');
  };
  const answer = await start({ task: 'Read', harness: 'codex' });
  assert.equal(answer.ok, false);
  assert.doesNotMatch(answer.message, /untrusted/);
  assert.match(answer.message, /couldn’t reach builder /);
  assert.match(answer.message, /Settings › Hosts/);
  assert.equal(sent.mock.callCount(), 0);
});

test('the AppArmor advice tells the agent to start /bin/sh on the host first', async (t) => {
  const { start } = await room(t);
  const answer = await start({ task: 'Read', harness: 'codex' });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /start.*\/bin\/sh.*host/i);
});

async function discover(hosts, profile) {
  const name = 'bwrap-userns-restrict';
  const programs = await findPrograms({
    home: '/opt/test',
    settings: {},
    env: { PATH: '/usr/bin' },
    isExecutable: async (path) => ['/usr/bin/codex', '/usr/bin/bwrap', '/usr/bin/agy', '/usr/bin/claude'].includes(path),
    listDir: async (dir) => (dir === '/etc/apparmor.d' ? [name] : []),
    execFile: (file, _args, _opts, cb) => cb(null, file === 'git' ? 'git version 2.56.1' : '1.6.6', ''),
    userns: {
      platform: 'linux',
      realpath: async (path) => path,
      readFile: async (path) => (path === '/etc/apparmor.d/' + name ? profile : '1'),
    },
  });
  Object.assign(await hosts.ensureWelcome(), programs);
  return programs.problems.map((p) => p.code);
}

test('a Codex Auto helper starts with AppArmor’s bwrap-userns-restrict profile', async (t) => {
  const { hosts, start, sent, rt } = await room(t);
  const profile = readFileSync(new URL('./fixtures/apparmor/bwrap-userns-restrict', import.meta.url), 'utf8');
  const problems = await discover(hosts, profile);
  const answer = await start({ task: 'Read', harness: 'codex', here: true });
  assert.equal(answer.ok, true, answer.message);
  assert.deepEqual(problems, ['userns-antigravity']);
  assert.equal(sent.mock.callCount(), 1);
  const [{ persona }] = children(rt);
  assert.equal(persona.backend, 'codex');
  assert.equal(persona.permissionMode, 'auto');
});

for (const harness of ['codex', 'antigravity-cli']) {
  test(`an inconclusive profile leaves a warning but lets Auto start a helper on ${harness}`, async (t) => {
    const { hosts, start, sent, rt } = await room(t);
    const problems = await discover(hosts, '/usr/bin/bwrap { include <local/bwrap> }\n/usr/bin/agy { include <local/agy> }');
    const answer = await start({ task: 'Read', harness, here: true });
    assert.equal(answer.ok, true, answer.message);
    assert.deepEqual(problems, ['userns-codex-uncertain', 'userns-antigravity-uncertain']);
    assert.doesNotMatch(answer.message, /AppArmor|untrusted/);
    assert.equal(sent.mock.callCount(), 1);
    assert.equal(children(rt)[0].persona.backend, harness);
  });
}
