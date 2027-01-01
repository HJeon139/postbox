// Background work a Claude Code process takes with it when it closes by itself (#1614, server/adapters/
// claude-subagent-work.mjs): its agent is woken once and told what, here and on a host. subagent-stopped.jsonl is the CLI
// as a host ran it (2.1.339, the prompt as all of stdin) with its own ceiling at 25 s: it stopped a subagent whose
// command still ran, sent the result it had held back, and exited 0.

import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { lostWork } from '../server/adapters/claude-subagent-work.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { fixtureLines } from './fake-daemon.mjs';
import { room, sleep, until } from './live-process-room.mjs';
import { until as hostUntil, rig, settled } from './remote-turns-helpers.mjs';

const told = (/** @type {any} */ rt, /** @type {string} */ sessionId) =>
  rt.delivery.inbox(sessionId).filter((/** @type {any} */ e) => /Claude Code ended by itself/.test(e.message?.text ?? ''));
const lostIn = (/** @type {any[]} */ events) => {
  const work = lostWork();
  for (const e of events) work.read(e);
  return work.lost();
};

const STOPPED = ['subagent-stopped.jsonl', 'background-moved-output.jsonl'];

test('what the CLI stopped with no word from its agent since is lost; every other recording that ran to its end lost nothing', () => {
  assert.deepEqual(lostIn(fixture('subagent-stopped')), { names: ['Run job.sh in background'], commands: false });
  assert.deepEqual(lostIn(fixture('background-moved-output')), { names: [], commands: true });
  const names = readdirSync(new URL('fixtures/claude-code/', import.meta.url)).filter((f) => f.endsWith('.jsonl') && !STOPPED.includes(f));
  assert.ok(names.length > 20);
  for (const f of names) assert.deepEqual(lostIn(fixture(f.replace('.jsonl', ''))), { names: [], commands: false }, f);
});

test('an agent that stopped its subagent itself goes on after it, so nothing is lost', () => {
  const events = fixture('subagent-stopped');
  const stop = events.findIndex((e) => e.subtype === 'task_notification' && e.status === 'stopped');
  const word = { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: 'I stopped it.' }] } };
  assert.deepEqual(lostIn([...events.slice(0, stop + 1), word, ...events.slice(stop + 1)]).names, []);
});

/** @coder between turns, with a background subagent running in its process: the recording up to its first words. */
async function withSubagent() {
  const lines = fixture('subagent-stopped');
  const at = lines.findIndex((e) => e.subtype === 'task_updated');
  const result = lines.find((e) => e.type === 'result');
  // With stdin open the result comes at the reply, as in every live recording.
  const r = room([[...lines.slice(0, at), result], 'block']);
  r.rt.sendMessage(r.t.id, { text: '@coder have a subagent run the job' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true, 'the turn ended with its process running on');
  return r;
}
const crash = (/** @type {any} */ child) => {
  child.ended = true;
  child.emit('exit', null, 'SIGKILL');
  child.emit('close', null, 'SIGKILL');
};

test('here: a process that dies between turns wakes its agent once, and names the subagent it took', { timeout: 15_000 }, async () => {
  const { rt, se, spawned, children } = await withSubagent();
  crash(children[0]);
  await until(() => spawned.length === 2, 'a turn woke the agent');
  assert.match(spawned[1].stdin, /Claude Code ended by itself while your background work ran, so that work is lost/);
  assert.match(spawned[1].stdin, /a background subagent or Monitor: Run job\.sh in background/);
  await until(() => !rt.running.busy(se.id), 'and that turn ended');
  await sleep(30);
  assert.equal(spawned.length, 2, 'woken once');
});

test('here: a background command whose process dies is named too, with what to check, since it may run on', { timeout: 15_000 }, async () => {
  // background-done held after line 33: its first turn ended at its result, its command still running.
  const r = room(['background-done', 'block'], { pauseAfter: 33, resume: new Promise(() => {}) });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the turn ended with its process running on');
  const [job] = r.store.state.sessions[r.se.id].jobs;
  crash(r.children[0]);
  await until(() => r.spawned.length === 2, 'a turn woke the agent');
  assert.ok(r.spawned[1].stdin.includes(job.id), 'the job, by its id');
  assert.match(r.spawned[1].stdin, /whether a command it left still runs/);
});

test('here: a Stop that ends the process tells its agent nothing of the kind', { timeout: 15_000 }, async () => {
  const { rt, se, killed } = await withSubagent();
  rt.stop(se.id, { by: 'you', jobs: 'stop' });
  await until(() => killed.length > 0 && !rt.running.executionOf(se.id), 'the process was stopped');
  await sleep(30);
  assert.equal(told(rt, se.id).length, 0);
});

test('on a host: a subagent the CLI stopped, in a turn that ends as a success, wakes its agent', { timeout: 15_000 }, async () => {
  const r = rig({ daemon: { lines: fixtureLines('subagent-stopped') } });
  r.rt.sendMessage(r.t.id, { text: 'have a subagent run the job' });
  await hostUntil(() => r.d.turns.size === 1, 'the turn to start on the host');
  const [turn] = [...r.d.turns.keys()];
  await hostUntil(() => r.d.turns.get(turn).acked === r.d.turns.get(turn).out.at(-1).next, 'the stream to be applied');
  r.d.lines = fixtureLines('block');
  r.d.end(turn);
  await hostUntil(() => r.d.turns.size === 2, 'a turn that tells it');
  const [entry, ...more] = told(r.rt, r.se().id);
  assert.match(entry.message.text, /Run job\.sh in background/);
  assert.equal(more.length, 0);
  r.d.end([...r.d.turns.keys()][1]);
  await settled(r);
});
