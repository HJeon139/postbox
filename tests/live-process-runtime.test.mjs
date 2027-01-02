// #1975, slice 2, part 2a (designs/508/1975-live-process.md): through the normal turn path, with the real Claude Code
// adapter playing a recorded stream (tests/fixtures/claude-code/background-done.jsonl, 2.1.296) as a CLI holding stdin
// open would. The turn ends at its result while the process runs its job; the session stays busy and a message for it
// waits; a call between turns reads, and writes what #2146 allows; the job’s end is a turn the CLI starts itself; and at the exit
// what waited starts, in a process of its own.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEEDS_TURN } from '../server/background-period.mjs';
import { handleMcp } from '../server/mcp.mjs';
import { callerOf } from '../server/mcp-caller.mjs';
import * as arrange from './arrange.mjs';
import { room, sleep, until } from './live-process-room.mjs';

const call = (/** @type {any} */ rt, /** @type {string} */ sessionId, /** @type {string} */ name, /** @type {any} */ args, /** @type {string} */ token) =>
  handleMcp(rt, sessionId, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token);

/**
 * A call with the process’s token between turns: a read runs, a write lands in the last turn’s thread (#2146), one that
 * needs a turn doesn’t run, nor a prompt for a call nothing showed.
 */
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
  assert.equal(write.result?.isError, false, 'a write lands in the last turn’s thread (background-period.mjs)');
  assert.equal(Object.keys(store.state.glossary[threadId] ?? {}).length, 1);
  const before = store.items(threadId).length;
  const choice = { id: 'c', type: 'choice', version: 1, fallback: 'Pick', options: [{ id: 'a', label: 'A' }] };
  const ask = await call(rt, sessionId, 'show_block', { block: choice }, token);
  assert.equal(ask.result.content[0].text, NEEDS_TURN, 'a block that asks the person needs a turn');
  assert.equal(store.items(threadId).length, before, 'nothing written');
  const asked = await call(rt, sessionId, 'permission_prompt', { tool_name: 'Bash', input: { command: 'ls' } }, token);
  assert.match(JSON.stringify(asked), /it saw no call of this turn/);
}

/** A progress step the running turn shows for its job, still running when the turn ends (#2154’s rule holds it). */
function showPlan(/** @type {any} */ rt, /** @type {any} */ store, /** @type {string} */ threadId, /** @type {string} */ sessionId) {
  const steps = [{ id: 's1', label: 'Run the job', state: 'running' }];
  const block = { id: 'bk_plan', type: 'progress', version: 1, title: 'Plan', fallback: 'Plan', steps };
  store.emit('item.add', { threadId, item: { id: 'it_plan', kind: 'block', sessionId, turnId: rt.turns.get(sessionId)?.id, valid: true, block } });
}

test('#1975 a turn ends at its result while its job runs on, and what waits for the agent starts at the process’s exit', { timeout: 15_000 }, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  // Held after line 33, past the first result (line 32) and before the job’s end (line 34): between turns.
  const { rt, store, t, se, spawned } = room(['background-done', 'block'], { pauseAfter: 33, resume });
  rt.sendMessage(t.id, { text: '@coder run the job in the background' });
  await until(() => rt.turns.has(se.id), 'the first turn started');
  showPlan(rt, store, t.id, se.id);
  await until(() => rt.running.executionOf(se.id)?.outlived === true && spawned[0]?.paused, 'the first turn ended with its process running on');
  const stepState = () => store.item(t.id, 'it_plan')?.block.steps[0].state;
  assert.equal(stepState(), 'running', 'the step holds while the process works on, not stalled at the turn’s end');
  const execution = /** @type {any} */ (rt.running.executionOf(se.id));
  assert.equal(rt.turns.has(se.id), false, 'no turn runs: the first ended at its result');
  assert.equal(store.items(t.id).find((i) => i.kind === 'agent')?.status, 'done', 'its reply is done');
  assert.equal(rt.running.busy(se.id), false, 'an idle process doesn’t keep the session busy: a message is offered to it (2b)');
  const shown = store.state.sessions[se.id];
  // A message can enter the process (2b), so nothing waits on it: the agent reads as free, its job running (agent-state).
  assert.deepEqual([shown.state, shown.background], ['idle', false], 'and reads as free, not waiting on background work');
  await callsBetweenTurns(rt, store, t.id, se.id, execution.token);
  // A job’s own Stop reaches the live process with no turn running (kept-jobs.mjs): here it finds no shell to stop,
  // since the stand-in CLI has none, and says so, rather than that it can’t reach the process.
  const job = store.state.sessions[se.id].jobs?.find((/** @type {any} */ j) => j.state === 'running');
  assert.ok(job, 'the job is recorded as running');
  await assert.rejects(rt.stopJob(se.id, job.id), /couldn’t find that job’s process/);
  // A rule the person allowed once starts a process of its own (#2156), so this message can’t enter the running one.
  arrange.setSession(rt, se.id, { allowOnce: ['Bash(ls)'] });
  rt.turnService.run(se.id, { kind: 'user', text: 'And then this.' });
  await sleep(20);
  assert.equal(spawned.length, 1, 'the message waits: it can’t enter the old process, and no second one starts');
  assert.equal(spawned[0].stdin.split('\n').filter(Boolean).length, 1, 'nothing more was written to it');
  go(); // the job ends: the CLI starts a turn of its own for it, then exits
  await until(() => spawned.length === 2, 'the waiting message started a turn of its own, in a new process');
  await until(() => !rt.running.busy(se.id), 'and it ended');
  assert.notEqual(store.state.sessions[se.id].background, true, 'nothing left waiting on background work');
  // It stalls at the result after which the snapshot listed nothing, the job’s turn’s, not later at the exit (#2146).
  assert.equal(stepState(), 'stalled', 'the step held while the job ran stalls once nothing is listed');
  const told = (/** @type {RegExp} */ re) => spawned.some((s) => re.test(s.stdin));
  await until(() => told(/Step “Run the job” was still running when your turn ended/), 'and the agent is told, in that turn’s lint turn');
  assert.equal(told(/Your background work ended while progress steps were running/), false, 'not again at the exit');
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
  arrange.setSession(rt, se.id, { allowOnce: ['Bash(ls)'] }); // so the message waits for the exit (#2156)
  rt.turnService.run(se.id, { kind: 'user', text: 'And then this.' });
  assert.equal(arrange.stopTurn(rt, se.id, { jobs: 'stop' }), true, 'Stop found the process');
  assert.equal(callerOf(rt, se.id, token), null, 'its token is refused from the Stop, before it exits');
  await until(() => killed.length > 0, 'the process got its signal');
  await until(() => spawned.length === 2, 'the waiting message started a turn of its own, in a new process');
  await until(() => !rt.running.busy(se.id), 'and it ended');
});
