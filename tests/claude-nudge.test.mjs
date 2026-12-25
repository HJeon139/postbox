// A line written into a running turn (#2413): into Claude Code only while a call of the agent’s own runs, so it never starts
// a turn of its own, and into Codex with turn/steer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nudges } from '../server/adapters/claude-nudge.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { steer } from '../server/adapters/codex-steer.mjs';
import { CODEX_ROOT, fakeAppServer } from './codex-fixture.mjs';

const call = (/** @type {string} */ id, /** @type {string | null} */ parent = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: { content: [{ type: 'tool_use', id, name: 'Bash', input: {} }] },
});
const done = (/** @type {string} */ id) => ({
  type: 'user',
  parent_tool_use_id: null,
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
});

function process() {
  /** @type {any[]} */
  const wrote = [];
  /** @type {(text: string) => void} */
  let say = () => {};
  const ctx = { busy: (/** @type {any} */ f) => (say = f) };
  const turn = { ctx, owed: /** @type {any[]} */ ([]) };
  const state = { turn: /** @type {any} */ (turn), can: true };
  const n = nudges({ write: (line) => wrote.push(JSON.parse(line)), turn: () => state.turn, can: () => state.can });
  n.offer(ctx);
  return { wrote, say: (/** @type {string} */ t) => say(t), read: n.read, offer: n.offer, turn, state };
}

test('#2413 it’s written while a call runs, to be read next, and owed a replay that marks nothing accepted', () => {
  const p = process();
  p.read(call('a'));
  p.say('Someone waits.');
  assert.equal(p.wrote.length, 1);
  assert.equal(p.wrote[0].priority, 'next');
  assert.equal(p.wrote[0].message.content[0].text, 'Someone waits.');
  assert.deepEqual(p.turn.owed, [{ own: false, entries: [] }]);
});

test('#2413 between calls it waits for the next one, and a subagent’s call isn’t one', () => {
  const p = process();
  p.read(call('a'));
  p.read(done('a'));
  p.say('Someone waits.');
  p.read(call('b', 'a'));
  assert.equal(p.wrote.length, 0);
  p.read(call('c'));
  assert.equal(p.wrote.length, 1);
  p.read(call('d'));
  assert.equal(p.wrote.length, 1, 'once');
});

test('#2413 it’s dropped once its turn has ended, or the process takes no more input', () => {
  const ended = process();
  ended.say('Someone waits.');
  ended.read({ type: 'result' });
  ended.read(call('a'));
  const next = process();
  next.say('Someone waits.');
  next.state.turn = { ctx: {}, owed: [] };
  next.read(call('a'));
  const closed = process();
  closed.state.can = false;
  closed.say('Someone waits.');
  closed.read(call('a'));
  assert.deepEqual([ended.wrote, next.wrote, closed.wrote], [[], [], []]);
});

test('#2413 Codex takes it with turn/steer, for the turn that runs, and one it refuses changes nothing', async () => {
  /** @type {any[]} */
  const seen = [];
  /** @type {any} */
  let server;
  /** @type {(text: string) => any} */
  let say = () => {};
  const spawnImpl = () => (server = fakeAppServer(seen, { hold: true }));
  const ctx = {
    persona: { handle: 'gpt', model: 'auto', permissionMode: 'auto' },
    project: { folder: `${CODEX_ROOT}/project` },
    handles: ['gpt'],
    state: {},
    signal: new AbortController().signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=s1',
    text: () => {},
    activity: () => {},
    status: () => {},
    saveState: () => {},
    checkpoint: () => {},
    pathOf: () => null,
    busy: (/** @type {any} */ f) => (say = f),
  };
  const run = new CodexAdapter({ workRoot: CODEX_ROOT, spawnImpl, kill: () => true, listProcesses: async () => [] }).deliver(
    {},
    { kind: 'user', text: 'Hi' },
    ctx,
  );
  while (!seen.some((m) => m.method === 'turn/start')) await new Promise((r) => setImmediate(r));
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const took = say('Someone waits.');
  while (!seen.some((m) => m.method === 'turn/steer')) await new Promise((r) => setImmediate(r));
  const steer = seen.find((m) => m.method === 'turn/steer');
  assert.deepEqual(steer.params, { threadId: 'thr_fake', expectedTurnId: 'turn_fake', input: [{ type: 'text', text: 'Someone waits.' }] });
  server.stdout.write(`${JSON.stringify({ id: steer.id, error: { code: -32600, message: 'no active turn to steer' } })}\n`);
  assert.equal(await took, false, 'and says so, for what was said to be said another way (#2654)');
  server.stdout.write(`${JSON.stringify({ method: 'turn/completed', params: { turn: { id: 'turn_fake', status: 'completed' } } })}\n`);
  await run;
});

test('#2654 two said between calls are written together, so the later doesn’t drop the earlier', () => {
  const p = process();
  p.say('Your parent wrote.');
  p.say('Your parent wrote again.');
  p.read(call('a'));
  assert.equal(p.wrote.length, 1);
  assert.equal(p.wrote[0].message.content[0].text, 'Your parent wrote.\n\nYour parent wrote again.');
});

test('#2654 only within one turn: what was said to a turn that ended isn’t written with the next turn’s', () => {
  const p = process();
  p.say('Your parent wrote.');
  /** @type {(text: string) => void} */
  let sayNext = () => {};
  const next = { busy: (/** @type {any} */ f) => (sayNext = f) };
  p.state.turn = { ctx: next, owed: [] };
  p.offer(next);
  sayNext('Your parent wrote again.');
  p.read(call('a'));
  assert.equal(p.wrote.length, 1);
  assert.equal(p.wrote[0].message.content[0].text, 'Your parent wrote again.');
});

test('#2654 a Codex turn that gives no answer in time didn’t take it, and one that answers did', async () => {
  const ctx = { state: { codexThreadId: 'thr' } };
  // The wait doesn’t hold a process open, so the test holds this one until it’s over.
  const held = setTimeout(() => {}, 5_000);
  try {
    assert.equal(await steer(() => new Promise(() => {}), ctx, 'turn', 'Your parent wrote.', 10), false);
    assert.equal(await steer(async () => ({}), ctx, 'turn', 'Your parent wrote.', 10), true);
  } finally {
    clearTimeout(held);
  }
});
