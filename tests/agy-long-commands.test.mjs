// What an Antigravity agent here is told about a command over a minute (#1614). Started with nohup and its output in a
// file, it outlives the turn and its end wakes the agent (agy-leftovers.mjs), but no agent was told so: one held its
// turn 13.5 minutes for a check. A plain `&` job dies as its command returns.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { agentGuide, turnFacts } from '../server/adapters/guide.mjs';
import { tempDir } from './temp-dirs.mjs';

const BACKGROUND =
  /start it in the background from your folder: `mkdir -p \.postbox-output; nohup sh -c '<command>; echo "exit \$\?"; sleep 5' > \.postbox-output\/<name>\.txt 2>&1 &`/;
const TO_A_HELPER = /use here: true and model: "small"/;

/** The message one turn of `persona` gives agy, whose hook checks out as `hookProbe` says. */
async function messageOf(persona = {}, { hookProbe = async () => true, shell = '/bin/zsh', version = '1.4.7' } = {}) {
  const root = tempDir('pb-agy-long-');
  let message = '';
  const spawnImpl = (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
    message = args.find((a) => a.startsWith('--print=')) ?? '';
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => {} });
    setImmediate(() => {
      child.stdout.end();
      child.stderr.end();
      child.emit('close', 1);
    });
    return child;
  };
  const adapter = new AntigravityCliAdapter({
    workRoot: join(root, 'work'),
    settingsFile: join(root, 'settings.json'),
    spawnImpl: /** @type {any} */ (spawnImpl),
    env: { SHELL: shell },
    version,
    hookProbe,
  });
  const nop = () => {};
  const ctx = {
    signal: new AbortController().signal,
    mcpUrl: 'http://127.0.0.1:4280/mcp?session=se_1&token=t1',
    persona: { handle: 'gem', backend: 'antigravity-cli', model: 'gemini-3.8-flash-high', permissionMode: 'auto', tools: ['shell'], ...persona },
    project: null,
    handles: ['gem', 'dev'],
    room: [{ handle: 'dev', role: 'Writes code' }],
    state: {},
    saveState: nop,
    pathOf: () => null,
    text: nop,
    activity: nop,
    status: nop,
    reported: nop,
  };
  await adapter.deliver({}, { kind: 'user', text: 'hi' }, ctx).catch(nop); // the fake CLI ends with no result
  assert.match(message, /^--print=/, 'the turn ran');
  return message;
}

test('#1614 an Antigravity agent whose hook is confirmed runs a long command in the background itself, and is told its end wakes it', async () => {
  const message = await messageOf();
  assert.match(message, BACKGROUND);
  assert.match(message, /Its end wakes you once, so end your turn/);
  assert.match(message, /without nohup and the file it’s stopped as your command returns, without the sleep nothing wakes you when it fails at once/);
  assert.match(message, /To wait for a pull request’s checks, call schedule_wake with checks instead/);
  assert.match(message, /since nothing wakes you to do it\. The exception is a command you started in the background with nohup, as below: its end wakes you,/);
  assert.doesNotMatch(message, TO_A_HELPER);
  assert.doesNotMatch(message, /run_in_background/, 'which is Claude Code’s');
});

test('#1614 one whose command’s end wakes no one gives it to a temporary agent, as before', async () => {
  /** @type {[string, any, any][]} */
  const cases = [
    ['its hook didn’t check out', {}, { hookProbe: async () => false }],
    ['an agy with no hooks', {}, { version: '1.4.6' }],
    ['a shell whose group isn’t written down', {}, { shell: '/opt/homebrew/bin/fish' }],
    [
      'Run everything with nothing turned off, which runs no hook',
      { permissionMode: 'bypass', tools: ['shell', 'web.fetch', 'files.write'], canPublish: true },
      {},
    ],
  ];
  for (const [why, persona, o] of cases) {
    const message = await messageOf(persona, o);
    assert.doesNotMatch(message, /nohup/, why);
    assert.match(message, TO_A_HELPER, why);
  }
});

test('#1614 one with Shell off isn’t told to start a command', async () => {
  assert.doesNotMatch(await messageOf({ tools: ['web.fetch'] }), /nohup/);
});

test('#1614 a temporary agent on Antigravity isn’t told to leave a command running, since what it leaves ends with it', async () => {
  assert.doesNotMatch(await messageOf({ child: { by: 'se_1' } }), /nohup/);
});

test('#1614 the background advice is in the turn’s message, not in the rules file, which has no room for it', () => {
  const who = { persona: { handle: 'gem', backend: 'antigravity-cli', tools: ['shell'] }, handles: ['gem'] };
  assert.equal(agentGuide({ ...who, setup: false, jobsWake: 'nohup' }), agentGuide({ ...who, setup: false }));
  assert.match(turnFacts({ ...who, jobsWake: 'nohup' }), BACKGROUND, 'told when alone in its conversation too');
});
