// Each harness’s headroom (#2634) and the free places (#2650) reach a real turn: from the store’s quota through the turn’s context, into what Claude
// Code is given, for a new process and for a turn admitted into one that’s running.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { argsNow } from '../server/adapters/claude-admit.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { createFakeDaemon, fixtureLines } from './fake-daemon.mjs';
import { fakeHosts, until, VERSION } from './remote-turns-helpers.mjs';
import { tempDir } from './temp-dirs.mjs';

const H = 3_600_000;

/** A Claude Code process that records what it’s given and answers with a recorded turn. @param {string[]} inputs */
function fakeClaude(inputs) {
  const LINES = fixtureLines('block');
  return (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
    const stdin = new PassThrough();
    let given = args.join(' ');
    stdin.on('data', (d) => {
      given += d;
    });
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin, pid: 1 });
    setTimeout(() => {
      inputs.push(given);
      for (const l of LINES) child.stdout.write(`${l}\n`);
      child.stdout.end();
      setTimeout(() => child.emit('close', 0), 5);
    }, 20);
    return child;
  };
}

/**
 * One Claude Code turn on a runtime whose store has Claude Code’s quota, beside Kiro. picks: whether Claude Code here can
 * answer a pick in one call (server/child-pick.mjs, picksFor). Resolves with what the CLI was given.
 * @param {boolean} picks
 */
async function claudeTurn(picks) {
  /** @type {string[]} */
  const inputs = [];
  const work = tempDir('pb-headroom-');
  const store = new Store(null);
  // A second harness here, so the agent has a choice to make.
  const adapters = new AdapterRegistry()
    .register(new ClaudeCodeAdapter({ bin: 'claude', workRoot: work, spawnImpl: /** @type {any} */ (fakeClaude(inputs)) }))
    .register({ name: 'kiro-cli', capabilities: {} });
  if (picks) Object.assign(adapters.get('claude-code'), { tryModel: async () => {} });
  const rt = new Runtime({
    store,
    adapters,
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, build: { version: VERSION } },
    hosts: fakeHosts(createFakeDaemon({ autoEnd: false })),
  });
  if (picks) rt.adapters.models = /** @type {any} */ ({ last: () => [], tries: {} });
  store.emit('project', { id: 'p1', name: 'P', folder: work });
  const windows = [{ name: '5 h', used: 0.4, resetsAt: Date.now() + 3 * H }];
  store.emit('quota', { id: 'claude-code', backend: 'claude-code', host: null, status: 'ok', seenAt: Date.now(), windows });
  const p = rt.createPersona({ handle: 'coder', backend: 'claude-code' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  // A helper the agent started, running a long command in the background (#2648).
  const lead = Object.values(store.pending.sessions()).find((/** @type {any} */ se) => se.personaId === p.id);
  store.emit('persona', { id: 'pe_helper', handle: 'calm-swan', backend: 'claude-code', child: { parent: p.id, by: lead.id } });
  const job = { id: 'b1', command: 'npm run check', state: 'running', startedAt: Date.now() - 12 * 60_000 };
  store.emit('session', { id: 'se_helper', personaId: 'pe_helper', handle: 'calm-swan', threadId: t.id, jobs: [job] });
  rt.sendMessage(t.id, { text: 'hi' });
  await until(() => inputs.length >= 1, 'the turn');
  await until(() => !rt.turns.size && !rt.exiting.size, 'the turn to end');
  rt.remote.close();
  return inputs[0];
}

test('#2634 #2650 a Claude Code turn carries the headroom from the store’s quota, and the free places', async () => {
  const input = await claudeTurn(false);
  assert.match(input, /## Running now on this computer[\s\S]*- @calm-swan: `npm run check` for 12 min/);
  assert.match(input, /Choose by headroom/);
  assert.match(input, /- Claude Code: 5 h 40% used, resets in \d h/);
  assert.match(input, /- Kiro CLI: no usage reading/);
  assert.match(input, /Places free for temporary agents now[^\n]*: 4/);
  assert.doesNotMatch(input, /Postbox picks/, 'no pick can be asked here');
});

test('#2697 a Claude Code turn says Postbox picks where Claude Code here can answer the pick', async () => {
  const input = await claudeTurn(true);
  assert.match(input, /Leave out model, and Postbox picks each one’s harness, size and effort from its task/);
  assert.match(input, /To name a harness yourself, choose by headroom/);
});

test('#2634 #2650 a turn admitted into a running Claude Code process carries the headroom and free places too', () => {
  const ctx = {
    persona: { handle: 'agent', backend: 'claude-code', tools: ['shell'] },
    state: { claudeSessionId: 'session' },
    saveState: () => {},
    handles: ['agent'],
    room: [],
    headroom: '- Claude Code: 5 h 40% used\n- Codex: no usage reading',
    running: '## Running now on this computer\n\n- @calm-swan: `npm run check` for 12 min',
    places: 'Places free for temporary agents now: 2; one started past them waits.',
  };
  const turn = argsNow({ workRoot: '/work', cwd: '/work', session: {}, message: { kind: 'user', text: 'Go' }, ctx });
  assert.match(turn.prompt, /hoose by headroom: [^\n]*\n- Claude Code: 5 h 40% used\n- Codex: no usage reading/);
  assert.match(turn.prompt, /- @calm-swan: `npm run check` for 12 min/);
  assert.match(turn.prompt, /Places free for temporary agents now: 2;/);
});

test('#2697 a turn admitted into a running Claude Code process says Postbox picks only where it can', () => {
  for (const picks of [true, false]) {
    const ctx = {
      persona: { handle: 'agent', backend: 'claude-code', tools: ['shell'] },
      state: { claudeSessionId: 'session' },
      saveState: () => {},
      handles: ['agent'],
      room: [],
      picks,
    };
    const turn = argsNow({ workRoot: '/work', cwd: '/work', session: {}, message: { kind: 'user', text: 'Go' }, ctx });
    assert.equal(turn.prompt.includes('Leave out model, and Postbox picks'), picks);
  }
});
