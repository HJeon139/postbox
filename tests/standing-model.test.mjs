// The standing-ask reader’s model: a harness the conversation’s agents use, Claude Code first, and its newest
// low-cost model of its own vendor (server/standing-model.mjs, #2310). A fake CLI and a fake ask: nothing is called.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { readerOf } from '../server/standing-model.mjs';

/** A fake claude CLI that answers once its input ends, as claudeOnce reads it. @param {any[]} seen */
function fakeClaude(seen) {
  return (/** @type {string} */ bin, /** @type {string[]} */ args) => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null, signalCode: null });
    let prompt = '';
    child.stdin.on('data', (d) => {
      prompt += d;
    });
    child.stdin.on('end', () => {
      seen.push({ bin, args, prompt });
      child.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '{"keep":[]}', total_cost_usd: 0.0003 }));
      setImmediate(() => child.emit('close', 0));
    });
    return child;
  };
}

/**
 * A conversation whose agents run on these personas, on harnesses that list these models.
 * @param {any[]} personas @param {Record<string, string[]>} lists @param {{ claudeHere?: boolean }} [o]
 */
function rtWith(personas, lists, { claudeHere = true } = {}) {
  /** @type {any[]} */
  const seen = [];
  /** @type {any[]} */
  const asked = [];
  const adapter = (/** @type {string} */ name) => ({
    tryModel() {},
    ...(name === 'claude-code' ? { bin: '/bin/claude', spawn: fakeClaude(seen) } : {}),
  });
  const rt = {
    threads: { lineage: (/** @type {string} */ id) => (id === 'tp' ? ['tp', 'th'] : [id]) },
    sessions: { in: (/** @type {string} */ id) => (id === 'th' ? personas.map((p) => ({ id: `se_${p.id}`, personaId: p.id })) : []) },
    personas: { get: (/** @type {string} */ id) => personas.find((p) => p.id === id) },
    adapters: {
      names: () => Object.keys(lists),
      runsHere: (/** @type {string} */ b) => b !== 'claude-code' || claudeHere,
      get: adapter,
      models: {
        list: async (/** @type {string} */ b, /** @type {string | null} */ hostId) => ({ models: lists[hostId ? `${b}@${hostId}` : b] ?? [] }),
        tries: {
          async ask(/** @type {any[]} */ ...args) {
            asked.push(args);
            return { text: '{"keep":[]}' };
          },
        },
      },
    },
  };
  return { rt, seen, asked };
}

const CLAUDE = ['claude-opus-5-5', 'claude-haiku-4-5-20251001', 'claude-haiku-5-5'];

test('Claude Code comes first when an agent runs on it: its newest low-cost model, one call with no tools, and its cost', async () => {
  const personas = [
    { id: 'a', backend: 'codex' },
    { id: 'b', backend: 'claude-code' },
  ];
  const { rt, seen, asked } = rtWith(personas, { codex: ['gpt-5-luna'], 'claude-code': CLAUDE });
  const reader = await readerOf(rt, 'tp');
  assert.deepEqual(await reader?.('What stands?'), { text: '{"keep":[]}', costUsd: 0.0003 });
  assert.equal(seen.length, 1);
  const { args, prompt } = seen[0];
  assert.equal(args[args.indexOf('--model') + 1], 'claude-haiku-5-5');
  assert.ok(args.includes('--tools=') && args.includes('--no-session-persistence'));
  assert.equal(prompt, 'What stands?');
  assert.equal(asked.length, 0);
});

test('with no Claude Code, the first harness that answers one call alone, at low effort, with its own vendor’s model', async () => {
  const { rt, seen, asked } = rtWith([{ id: 'a', backend: 'codex' }], { codex: ['claude-haiku-5-5', 'gpt-5.5-luna', 'gpt-5.5'] });
  const reader = await readerOf(rt, 'th');
  assert.deepEqual(await reader?.('p'), { text: '{"keep":[]}' });
  const [[backend, hostId, model, ask]] = asked;
  assert.deepEqual([backend, hostId, model, ask], ['codex', null, 'gpt-5.5-luna', { prompt: 'p', effort: 'low' }], 'never another vendor’s model it lists');
  assert.equal(seen.length, 0);
});

test('Claude Code on a host reads through its ask there', async () => {
  const { rt, asked } = rtWith([{ id: 'a', backend: 'claude-code', remote: { hostId: 'linux' } }], { 'claude-code@linux': CLAUDE });
  await (await readerOf(rt, 'th'))?.('p');
  assert.deepEqual(asked[0].slice(0, 3), ['claude-code', 'linux', 'claude-haiku-5-5']);
});

test('no reader when no harness lists a low-cost model of its own vendor, or none answers one call alone', async () => {
  assert.equal(await readerOf(rtWith([{ id: 'a', backend: 'claude-code' }], { 'claude-code': ['claude-opus-5-5'] }).rt, 'th'), null);
  assert.equal(await readerOf(rtWith([{ id: 'a', backend: 'codex' }], { codex: ['claude-haiku-5-5'] }).rt, 'th'), null);
  assert.equal(await readerOf(rtWith([{ id: 'a', backend: 'claude-code' }], { 'claude-code': CLAUDE }, { claudeHere: false }).rt, 'th'), null);
  assert.equal(await readerOf(rtWith([], {}).rt, 'th'), null, 'a room with no agents');
});

test('a test’s reader comes first', async () => {
  const { rt } = rtWith([{ id: 'a', backend: 'claude-code' }], { 'claude-code': CLAUDE });
  const mine = async () => ({ text: '{}' });
  assert.equal(await readerOf({ ...rt, standing: mine }, 'th'), mine);
});
