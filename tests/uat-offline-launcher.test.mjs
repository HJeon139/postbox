// `- outside: none` (tools/uat/offline-launcher.mjs, offline-run.mjs): a scenario’s agents reach nothing outside this
// computer, on any backend it covers. tests/process/uat-away-fixtures.test.mjs tries the real sandbox.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { allowed, PROFILE, proxyEnv, VENDOR_HOSTS, withoutConnectors } from '../tools/uat/offline-launcher.mjs';
import { outsideEnv, preflightOutside } from '../tools/uat/offline-run.mjs';
import { runEnv } from '../tools/uat/run-env.mjs';
import { placedOn } from '../tools/uat/run-scenario.mjs';
import { parseScenario } from '../tools/uat/scenario.mjs';
import { runAgents } from '../tools/uat/seed.mjs';
import { tempDir } from './temp-dirs.mjs';

const scenario = (lines, phase = '') => parseScenario(`# S\n\n${lines}\n\nText.\n\n## Phase 1: Ask\n${phase}\nAsk.\n`);

test('the proxy connects to the model vendors’ hosts over TLS, and to nothing else', () => {
  for (const host of VENDOR_HOSTS) assert.equal(allowed(`${host}:443`), true, host);
  for (const target of [
    'api.anthropic.com:25',
    'example.com:443',
    'evil-api.anthropic.com:443',
    'api.anthropic.com.example.com:443',
    'gmail.googleapis.com:443',
    '',
    undefined,
  ])
    assert.equal(allowed(target), false, String(target));
});

test('the sandbox’s rules refuse connections, Apple events and opening an app, and this computer’s ports stay open', () => {
  for (const rule of ['(deny network-outbound)', '(allow network-outbound (remote ip "localhost:*"))', '(deny appleevent-send)', '(deny lsopen)'])
    assert.ok(PROFILE.includes(rule), rule);
  assert.ok(PROFILE.includes('(remote unix-socket (regex #"^/private/(tmp|var/folders/[^/]+/[^/]+/T)/pb"))'), 'only the sockets Postbox’s tests make');
  const env = proxyEnv({ KEEP: '1', POSTBOX_MEDIA: '/m', POSTBOX_CLAUDE_RECORD: '/s', POSTBOX_UAT_RECORD: '1', POSTBOX_CODEX_BIN: '/b' }, 4000);
  assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:4000');
  assert.match(String(env.NO_PROXY), /127\.0\.0\.1/, 'Postbox’s own server isn’t behind the proxy');
  assert.equal(env.KEEP, '1');
  const ours = Object.keys(env).filter((name) => name.startsWith('POSTBOX_'));
  assert.deepEqual(ours, ['POSTBOX_MEDIA'], 'tests an agent runs record nothing among the run’s streams');
});

test('Codex’s connectors are off in a turn, and another CLI’s arguments are its own', () => {
  assert.deepEqual(withoutConnectors(['app-server', '--listen', 'stdio://']).slice(3), ['-c', 'features.apps=false', '-c', 'features.computer_use=false']);
  assert.deepEqual(withoutConnectors(['-p', 'hi']), ['-p', 'hi']);
});

test('only a scenario that says so is put behind the launcher, on every backend it names', () => {
  assert.deepEqual(outsideEnv(scenario('- agents: developer'), '/nowhere'), {});
  const paths = { streams: 's', kiroStreams: 'k', agyStreams: 'a', codexStreams: 'c' };
  const env = runEnv({ gate: { env: {} }, paths, scenario: scenario('- outside: none'), dir: tempDir('pb-offline-'), faults: null });
  for (const name of ['POSTBOX_CLAUDE_BIN', 'POSTBOX_CODEX_BIN', 'POSTBOX_AGY_BIN'])
    assert.match(readFileSync(env[name], 'utf8'), /offline-launcher\.mjs' '[^']+' "\$@"/, name);
});

test('a scenario the sandbox can’t cover is refused before it runs', () => {
  const env = (s) => () => outsideEnv(s, '/nowhere');
  assert.throws(env(scenario('- outside: none\n- backends: critic=kiro-cli')), /doesn’t cover kiro-cli/);
  assert.throws(env(scenario('- outside: none', '\n- fault: fail-before-output developer 1\n')), /use one/);
});

test('the run stops when a way out is open, and when the sandbox never started', () => {
  const spawn = (stdout) => /** @type {any} */ (() => ({ stdout, stderr: 'no sandbox' }));
  assert.throws(() => preflightOutside({}, '/w', spawn('OPEN a mail command\ntried\n')), /could still reach a mail command/);
  assert.throws(() => preflightOutside({}, '/w', spawn('')), /didn’t start.*no sandbox/);
  assert.doesNotThrow(() => preflightOutside({}, '/w', spawn('tried\n')));
});

test('its agents have no Web and load none of the person’s servers, and one whose own sandbox can’t nest runs without it', () => {
  const personas = ['developer', 'critic'].map((handle) => ({ handle, tools: ['shell', 'web.fetch'], permissionMode: 'auto' }));
  const opt = { 'agent-model': 'claude-haiku-5-5', 'agent-effort': 'low' };
  const placed = placedOn(scenario('- agents: developer, critic\n- outside: none'), 'developer=codex:gpt-6-luna');
  const [developer, critic] = runAgents(placed, opt, personas, null);
  assert.deepEqual([developer.backend, developer.model, developer.permissionMode, developer.tools], ['codex', 'gpt-6-luna', 'bypass', ['shell']]);
  assert.deepEqual([critic.model, critic.permissionMode, critic.usesHostSetup, critic.tools], ['claude-haiku-5-5', 'auto', false, ['shell']]);
  const [open] = runAgents(scenario('- agents: developer, critic'), opt, personas, null);
  assert.deepEqual([open.tools, open.usesHostSetup], [['shell', 'web.fetch'], undefined], 'any other scenario’s agents are as they were');
});

test('--backends that can’t be read, or names an agent the scenario doesn’t have, is refused', () => {
  const s = scenario('- agents: developer, critic');
  assert.equal(placedOn(s, undefined), s);
  assert.throws(() => placedOn(s, 'developer codex'), /--backends takes/);
  assert.throws(() => placedOn(s, 'writer=codex:gpt-6-luna'), /names @writer/);
});
