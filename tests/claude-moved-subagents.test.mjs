// An agent that waits only on its subagents takes a message that waits for it (#1614, server/adapters/
// claude-moved-subagents.mjs): Postbox has the CLI move those subagents to the background, so the turn ends and the
// message gets one. subagent-moved.jsonl is that, recorded through Postbox on 2.1.339: a subagent in the foreground runs
// a 90 s command, a question comes 15 s in, the call returns at once, the question is answered while the command runs,
// and the subagent’s end starts a turn that reports it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { movedSubagents } from '../server/adapters/claude-moved-subagents.mjs';
import * as arrange from './arrange.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { room, until } from './live-process-room.mjs';

const call = (/** @type {string} */ id, name = 'Agent', /** @type {string | null} */ by = null) => ({
  type: 'assistant',
  parent_tool_use_id: by,
  message: { content: [{ type: 'tool_use', id, name, input: {} }] },
});
const returned = (/** @type {string} */ id, /** @type {string | null} */ by = null) => ({
  type: 'user',
  parent_tool_use_id: by,
  message: { content: [{ type: 'tool_result', tool_use_id: id }] },
});
const started = (/** @type {string} */ id) => ({ type: 'system', subtype: 'task_started', task_id: `t-${id}`, tool_use_id: id, is_backgrounded: false });

/** The follower, with a message waiting or not, and what it wrote to the CLI. */
function follow(waits = true) {
  const o = { waits, looks: 0, /** @type {any[]} */ asked: [] };
  const wanted = () => {
    o.looks++;
    return o.waits;
  };
  const m = movedSubagents({ write: (line) => o.asked.push(JSON.parse(line)), wanted });
  return Object.assign(o, { free: m.free, read: (/** @type {any[]} */ ...es) => es.forEach(m.read), ids: () => o.asked.map((a) => a.request.tool_use_id) });
}

test('a running subagent is moved once for a message: one that came before it, or one that comes while it runs', () => {
  const before = follow();
  before.read(call('a'));
  before.free();
  assert.deepEqual(before.ids(), [], 'not before the CLI runs it');
  before.read(started('a'));
  assert.deepEqual(before.asked[0].request, { subtype: 'background_tasks', tool_use_id: 'a' });
  before.read(call('x', 'Bash', 'a'), returned('x', 'a'));
  before.free();
  assert.equal(before.asked.length, 1, 'asked once');

  const during = follow(false);
  during.read(call('a'), started('a'));
  during.free();
  assert.deepEqual(during.ids(), [], 'nothing waits, so the agent waits for its subagent as it meant to');
  during.waits = true;
  during.free();
  assert.deepEqual(during.ids(), ['a']);
});

test('whether a message waits is looked at once a turn, and when one starts to, not at each call a subagent makes', () => {
  const o = follow(false);
  o.read(call('a'), started('a'));
  for (let i = 0; i < 100; i++) o.read(call(`x${i}`, 'Bash', 'a'), returned(`x${i}`, 'a'));
  assert.equal(o.looks, 1);
  o.waits = true;
  o.free();
  assert.deepEqual([o.looks, o.ids()], [2, ['a']]);
  // One left waiting as the turn ended, which nothing announces again, is found in the next.
  const next = follow(false);
  next.read(call('a'), started('a'), returned('a'), { type: 'result' });
  next.waits = true;
  next.read(call('b'), started('b'));
  assert.deepEqual(next.ids(), ['b']);
});

test('every subagent the agent waits for is moved, and none while it waits for something else too', () => {
  const o = follow();
  o.read(call('a'), call('b'), call('c', 'Bash'), started('a'), started('b'), started('c'));
  assert.deepEqual(o.ids(), [], 'its turn would wait for the command anyway');
  o.read(returned('c'));
  assert.deepEqual(o.ids(), ['a', 'b']);
  o.read(call('d'), started('d'));
  assert.deepEqual(o.ids(), ['a', 'b', 'd'], 'one that starts beside them, alone');
});

test('a subagent of a subagent, and a call that has returned, are left alone', () => {
  const o = follow();
  o.read(call('a', 'Agent', 'outer'), started('a'));
  o.read(call('b'), returned('b'), started('b'));
  o.free();
  assert.deepEqual(o.ids(), []);
});

test('a call the CLI didn’t move is asked for again at the next chance, and a CLI without the request is asked once', () => {
  const o = follow();
  const answer = (/** @type {any} */ r) => ({ type: 'control_response', response: { request_id: o.asked.at(-1).request_id, ...r } });
  o.read(call('a'), started('a'));
  o.read(answer({ subtype: 'success', response: { backgrounded: false } }), returned('x', 'a'));
  assert.deepEqual(o.ids(), ['a', 'a']);
  o.read(answer({ subtype: 'error', error: 'Unsupported control request subtype' }), returned('x', 'a'), call('b'), started('b'), returned('a'));
  assert.equal(o.asked.length, 2);
});

const EVENTS = fixture('subagent-moved');
const RUNS = EVENTS.findIndex((e) => e.parent_tool_use_id && e.type === 'assistant') + 1;
const AGENT = EVENTS.find((e) => e.type === 'assistant' && e.message.content[0].name === 'Agent').message.content[0].id;
const written = (/** @type {any} */ run) =>
  run.stdin
    .split('\n')
    .filter(Boolean)
    .map((/** @type {string} */ l) => JSON.parse(l));

/** @coder waiting for its subagent, whose command runs; the CLI goes on at `go`. */
async function waiting(/** @type {(r: any) => void} */ change = () => {}) {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([EVENTS, 'block'], { pauseAfter: RUNS, resume });
  change(r);
  r.rt.sendMessage(r.t.id, { text: '@coder have a subagent run the job, and wait for it' });
  await until(() => r.spawned[0]?.paused, 'its subagent’s command runs');
  assert.equal(r.rt.running.busy(r.se.id), true);
  return { ...r, go };
}

test('a message to an agent that only waits for its subagent has that subagent moved, and is answered in the same process', { timeout: 15_000 }, async () => {
  const { rt, t, store, spawned, go } = await waiting();
  assert.equal(written(spawned[0]).length, 1, 'nothing is moved while nothing waits');
  rt.sendMessage(t.id, { text: '@coder what is 17 times 23?' });
  await until(() => written(spawned[0]).length === 2, 'the CLI was asked');
  assert.deepEqual(written(spawned[0])[1].request, { subtype: 'background_tasks', tool_use_id: AGENT });
  go();
  await until(() => written(spawned[0]).length === 3, 'the turn ended, and the message entered the process');
  assert.match(written(spawned[0])[2].message.content[0].text, /what is 17 times 23\?/);
  await until(() => store.items(t.id).some((/** @type {any} */ i) => i.kind === 'agent' && i.text === '391'), 'its answer');
  assert.equal(spawned.length, 1);
});

test('nothing is moved for a message the process couldn’t take: its rules were for its first turn alone, or it’s being ended', {
  timeout: 15_000,
}, async () => {
  const once = await waiting((r) => arrange.setSession(r.rt, r.se.id, { allowOnce: ['Bash(ls)'] }));
  once.rt.sendMessage(once.t.id, { text: '@coder what is 17 times 23?' });
  assert.equal(written(once.spawned[0]).length, 1);
  const ended = await waiting();
  ended.rt.running.retire(ended.se.id);
  ended.rt.sendMessage(ended.t.id, { text: '@coder what is 17 times 23?' });
  assert.equal(written(ended.spawned[0]).length, 1);
});

test('a subagent that waits for the person’s answer is moved too: its card stays, and its agent answers meanwhile', { timeout: 15_000 }, async () => {
  const { rt, t, se, store, spawned, go } = await waiting();
  const answer = rt.requestPermission(se.id, { tool: 'Bash', input: { command: 'ls' }, summary: 'run ls', agentId: AGENT });
  const card = () => store.items(t.id).find((/** @type {any} */ i) => i.kind === 'permission');
  await until(() => card()?.status === 'open', 'the card');
  rt.sendMessage(t.id, { text: '@coder what is 17 times 23?' });
  await until(() => written(spawned[0]).length === 2, 'the CLI was asked');
  let status = '';
  rt.bus.on('turn.ended', () => (status ||= card().status));
  go();
  await until(() => status !== '', 'the turn ended');
  assert.equal(status, 'open');
  rt.resolvePermission(t.id, card().id, 'allow');
  assert.equal((await answer).allow, true);
});
