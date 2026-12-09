// #1975, slice 2, part 2a (designs/508/1975-live-process.md): through the normal turn path, with the real Claude Code
// adapter playing a recorded stream (tests/fixtures/claude-code/background-done.jsonl, 2.1.296) as a CLI holding stdin
// open would. The turn ends at its result while the process runs its job; the session stays busy and a message for it
// waits; a call between turns reads but doesn’t write; the job’s end is a turn the CLI starts itself; and at the exit
// what waited starts, in a process of its own.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { callerOf } from '../server/mcp-caller.mjs';
import * as arrange from './arrange.mjs';
import { room, sleep, until } from './live-process-room.mjs';

const call = (/** @type {any} */ rt, /** @type {string} */ sessionId, /** @type {string} */ name, /** @type {any} */ args, /** @type {string} */ token) =>
  handleMcp(rt, sessionId, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token);

/** A call with the process’s token between turns: a read runs, a write and a permission prompt don’t, through callerOf. */
async function callsBetweenTurns(
  /** @type {any} */ rt,
  /** @type {any} */ store,
  /** @type {string} */ threadId,
  /** @type {string} */ sessionId,
  /** @type {string} */ token,
) {
  assert.ok(callerOf(rt, sessionId, token)?.between);
  assert.equal((await call(rt, sessionId, 'read_conversation', {}, token)).result?.isError, false);
  const write = await call(rt, sessionId, 'define_term', { term: 'W', definition: 'D' }, token);
  assert.match(write.result.content[0].text, /Postbox shows this in your next turn/);
  assert.deepEqual(store.state.glossary[threadId] ?? {}, {}, 'nothing written');
  const asked = await call(rt, sessionId, 'permission_prompt', { tool_name: 'Bash', input: { command: 'ls' } }, token);
  assert.match(JSON.stringify(asked), /No turn is open/);
}

test('#1975 a turn ends at its result while its job runs on, and what waits for the agent starts at the process’s exit', { timeout: 15_000 }, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  // Held after line 33, past the first result (line 32) and before the job’s end (line 34): between turns.
  const { rt, store, t, se, spawned } = room(['background-done', 'block'], { pauseAfter: 33, resume });
  rt.sendMessage(t.id, { text: '@coder run the job in the background' });
  // A progress step the turn shows for its job, still running when the turn ends (#2154’s rule holds it).
  await until(() => rt.turns.has(se.id), 'the first turn started');
  const steps = [{ id: 's1', label: 'Run the job', state: 'running' }];
  const plan = {
    id: 'it_plan',
    kind: 'block',
    sessionId: se.id,
    turnId: rt.turns.get(se.id)?.id,
    valid: true,
    block: { id: 'bk_plan', type: 'progress', version: 1, title: 'Plan', fallback: 'Plan', steps },
  };
  store.emit('item.add', { threadId: t.id, item: plan });
  await until(() => rt.running.executionOf(se.id)?.outlived === true && spawned[0]?.paused, 'the first turn ended with its process running on');
  const stepState = () => store.item(t.id, 'it_plan')?.block.steps[0].state;
  assert.equal(stepState(), 'running', 'the step holds while the process works on, not stalled at the turn’s end');
  const execution = /** @type {any} */ (rt.running.executionOf(se.id));
  assert.equal(rt.turns.has(se.id), false, 'no turn runs: the first ended at its result');
  assert.equal(store.items(t.id).find((i) => i.kind === 'agent')?.status, 'done', 'its reply is done');
  assert.equal(rt.running.busy(se.id), true, 'the session is busy while its process lives (2a)');
  const shown = store.state.sessions[se.id];
  assert.deepEqual([shown.state, shown.background], ['tool', true], 'and shows it waits on background work (#189’s ring), so a waiting message makes sense');
  await callsBetweenTurns(rt, store, t.id, se.id, execution.token);
  // A job’s own Stop reaches the live process with no turn running (kept-jobs.mjs): here it finds no shell to stop,
  // since the stand-in CLI has none, and says so, rather than that it can’t reach the process.
  const job = store.state.sessions[se.id].jobs?.find((/** @type {any} */ j) => j.state === 'running');
  assert.ok(job, 'the job is recorded as running');
  await assert.rejects(rt.stopJob(se.id, job.id), /couldn’t find that job’s process/);
  rt.turnService.run(se.id, { kind: 'user', text: 'And then this.' });
  await sleep(20);
  assert.equal(spawned.length, 1, 'the message waits: nothing new enters the old process, and no second one starts');
  go(); // the job ends: the CLI starts a turn of its own for it, then exits
  await until(() => spawned.length === 2, 'the waiting message started a turn of its own, in a new process');
  await until(() => !rt.running.busy(se.id), 'and it ended');
  assert.notEqual(store.state.sessions[se.id].background, true, 'nothing left waiting on background work');
  assert.equal(stepState(), 'stalled', 'the step held while the process ran stalls at its exit');
  assert.match(spawned[1].stdin, /Your background work ended while progress steps were running/, 'and the agent is told, in its next turn');
  const kinds = store
    .items(t.id)
    .filter((i) => i.kind === 'agent')
    .map((i) => i.status);
  assert.ok(
    kinds.every((s) => s === 'done'),
    `every reply finished: ${kinds.join(', ')}`,
  );
  assert.equal(rt.running.executionOf(se.id), undefined);
});

test('#1975 Stop with no turn running ends the process at once: its token is refused, and what waited starts after', { timeout: 15_000 }, async () => {
  const { rt, t, se, spawned, killed } = room(['background-done', 'block'], { pauseAfter: 33, resume: new Promise(() => {}) });
  rt.sendMessage(t.id, { text: '@coder run the job in the background' });
  await until(() => rt.running.executionOf(se.id)?.outlived === true && spawned[0]?.paused, 'the first turn ended with its process running on');
  const token = /** @type {any} */ (rt.running.executionOf(se.id)).token;
  rt.turnService.run(se.id, { kind: 'user', text: 'And then this.' });
  assert.equal(arrange.stopTurn(rt, se.id, { jobs: 'stop' }), true, 'Stop found the process');
  assert.equal(callerOf(rt, se.id, token), null, 'its token is refused from the Stop, before it exits');
  await until(() => killed.length > 0, 'the process got its signal');
  await until(() => spawned.length === 2, 'the waiting message started a turn of its own, in a new process');
  await until(() => !rt.running.busy(se.id), 'and it ended');
});
