// #2182: claims of #1975 slice 2a (designs/508/1975-live-process.md) that the integrator’s reviews of #2165 found no
// test held. Through the normal turn path, with the real Claude Code adapter playing background-done (2.1.296) as a CLI
// holding stdin open: its first result at line 32, the job’s end at 34, and a turn the CLI starts itself from 36 to
// its result at 65. Each test fails with the line it holds removed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { callerOf } from '../server/mcp-caller.mjs';
import { stopTurns } from '../server/turn-stop.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { room, until } from './live-process-room.mjs';

const call = (/** @type {any} */ rt, /** @type {string} */ sessionId, /** @type {string} */ name, /** @type {any} */ args, /** @type {string} */ token) =>
  handleMcp(rt, sessionId, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token);

/** The room held after `line`, with the first message sent; `go` lets the stand-in CLI play on. @param {number} line */
function heldAfter(line, stream = /** @type {string | any[]} */ ('background-done')) {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([stream, 'block'], { pauseAfter: line, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  return { ...r, go };
}

test('#2182 a turn the CLI starts itself holds the process’s token: its writes are accepted, as a turn’s', { timeout: 15_000 }, async () => {
  const r = heldAfter(36); // the report turn’s init, and nothing after it
  await until(() => r.spawned[0]?.paused && r.rt.turns.has(r.se.id), 'the CLI started a turn of its own');
  const execution = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
  const turn = r.rt.turns.get(r.se.id);
  assert.equal(turn.token, execution.token, 'the process’s token');
  assert.ok(callerOf(r.rt, r.se.id, execution.token)?.turn, 'a call with it is the turn’s');
  const write = await call(r.rt, r.se.id, 'define_term', { term: 'W', definition: 'D' }, execution.token);
  assert.equal(write.result?.isError ?? false, false, JSON.stringify(write.result));
  assert.equal(r.store.state.glossary[r.t.id]?.w?.definition ?? r.store.state.glossary[r.t.id]?.W?.definition, 'D', 'written');
  r.go();
});

test('#2182 a result that is an error fails its turn, though the process runs on past it', { timeout: 15_000 }, async () => {
  const events = fixture('background-done');
  // The first result (line 32), as an error the CLI reports: the turn ends there, failed, and the job runs on.
  events[31] = { ...events[31], subtype: 'error_during_execution', is_error: true, result: 'Something went wrong.' };
  const r = heldAfter(33, events);
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  const replies = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent');
  assert.equal(replies.at(-1)?.status, 'failed', `its reply failed: ${replies.map((i) => i.status).join(', ')}`);
  assert.equal(r.rt.turns.has(r.se.id), false, 'the turn ended at its result');
  r.go();
});

test('#2182 shutdown stops a process that runs on with no turn in it, and its group is signaled', { timeout: 15_000 }, async () => {
  const r = heldAfter(33); // between turns: past the first result (32), before the job’s end (34)
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  assert.equal(r.rt.turns.has(r.se.id), false);
  await stopTurns(r.rt, { graceMs: 2000 });
  assert.equal(r.rt.running.executionOf(r.se.id), undefined, 'it waited for the process to exit, or what it ran could outlive Postbox');
  assert.ok(
    r.killed.some(([pid, sig]) => pid < 0 && sig === 'SIGINT'),
    `the process’s group got Stop’s signal: ${JSON.stringify(r.killed)}`,
  );
});

test('#2182 an idle Stop that keeps the jobs hands the process’s running jobs to its stop; one that doesn’t, none', { timeout: 15_000 }, async () => {
  for (const jobs of /** @type {const} */ (['keep', 'stop'])) {
    const r = heldAfter(33);
    await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'between turns');
    const running = (r.store.state.sessions[r.se.id].jobs ?? []).filter((/** @type {any} */ j) => j.state === 'running');
    assert.equal(running.length, 1, 'the job runs');
    const execution = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
    const kept = /** @type {any[][]} */ ([]);
    const real = execution.control.stop;
    execution.control.stop = (/** @type {any[]} */ keep) => {
      kept.push(keep);
      return real(keep);
    };
    r.rt.stop(r.se.id, { by: 'you', jobs });
    assert.deepEqual(
      kept[0]?.map((j) => j.id),
      jobs === 'keep' ? [running[0].id] : [],
      jobs,
    );
    await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
  }
});

// The Monitor recording (2.1.296): each tick is a turn the CLI starts itself (81 to 96 the first) while the Monitor,
// a job, still runs. A Stop that keeps the jobs passes them to stopTurn, which then kills the CLI’s group at once and
// spares the job’s shells (process-group.mjs); one that doesn’t asks the group to stop with SIGINT.
test('#2182 a Stop of a turn the CLI started itself passes the jobs it keeps to the process’s stop', { timeout: 15_000 }, async () => {
  for (const jobs of /** @type {const} */ (['keep', 'stop'])) {
    const r = room(['monitor', 'block'], { pauseAfter: 81, resume: new Promise(() => {}) });
    r.rt.sendMessage(r.t.id, { text: '@coder watch it' });
    await until(() => r.spawned[0]?.paused && r.rt.turns.has(r.se.id), 'a tick’s turn runs, with the Monitor running');
    assert.equal((r.store.state.sessions[r.se.id].jobs ?? []).filter((/** @type {any} */ j) => j.state === 'running').length, 1);
    r.rt.stop(r.se.id, { by: 'you', jobs });
    await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
    assert.deepEqual(r.killed[0]?.[1], jobs === 'keep' ? 'SIGKILL' : 'SIGINT', `${jobs}: ${JSON.stringify(r.killed)}`);
  }
});

test('#2182 a run clock that holds the agent starts none of its turns, the CLI’s own included', { timeout: 15_000 }, async () => {
  const r = heldAfter(33);
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'between turns');
  // Its clock holds it now (paused, or past its budget): only what cliTurn reads of it.
  const clock = r.rt.runClock;
  r.rt.runClock = { ...(clock ?? {}), holds: () => true };
  r.go(); // the job’s end (34), and the report turn’s init (36)
  await until(() => r.spawned[0].paused === false, 'the CLI played on');
  await new Promise((done) => setTimeout(done, 40));
  r.rt.runClock = clock;
  assert.equal(r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent').length, 1, 'no reply for a turn of the CLI’s own');
});

/** A progress block with one step running, shown in the room’s thread by the agent’s turn. @param {any} r */
function showStep(r) {
  const plan = {
    id: 'it_plan',
    kind: 'block',
    sessionId: r.se.id,
    turnId: r.rt.turns.get(r.se.id)?.id ?? null,
    valid: true,
    block: { id: 'bk_plan', type: 'progress', version: 1, title: 'Plan', fallback: 'Plan', steps: [{ id: 's1', label: 'Run the job', state: 'running' }] },
  };
  r.store.emit('item.add', { threadId: r.t.id, item: plan });
  return () => r.store.item(r.t.id, 'it_plan')?.block.steps[0].state;
}

test('#2182 a running step holds while the process runs on, but not once Postbox is ending it', { timeout: 15_000 }, async () => {
  const r = heldAfter(33);
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'between turns');
  const step = showStep(r);
  const se = r.rt.store.pending.session(r.se.id);
  assert.equal(r.rt.checks.stallSteps({ threadId: r.t.id }, se).length, 0, 'held: the process works on');
  assert.equal(step(), 'running');
  /** @type {any} */ (r.rt.running.executionOf(r.se.id)).retiring = true; // Postbox has decided to end it
  assert.ok(r.rt.checks.stallSteps({ threadId: r.t.id }, se).length > 0, 'not held for a process being ended');
  assert.equal(step(), 'stalled');
  /** @type {any} */ (r.rt.running.executionOf(r.se.id)).retiring = false;
  r.go();
});

test('#2182 an exit that finds the record dropped or replaced still lets the messages that waited on it go on', { timeout: 15_000 }, async () => {
  const r = heldAfter(33);
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'between turns');
  const execution = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
  // A message the process turns away waits for the exit (under 2a, every message did).
  execution.control.admit = () => null;
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await until(() => execution.held.length === 1, 'it waits on the process');
  // The record goes before the process does, as the Stop watchdog drops it, but with its messages still held.
  r.rt.running.closeExecution(r.se.id, execution);
  r.go(); // the rest of the stream, then the exit
  await until(() => r.spawned.length === 2, 'the late exit let the message go on, in a process of its own');
  assert.match(r.spawned[1].stdin, /And then this\./);
});

test('#2182 the exit clears an idle Stop’s question even when the agent no longer reads as waiting', { timeout: 15_000 }, async () => {
  const r = heldAfter(33);
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'between turns');
  // The question Stop asked of an idle process (no turn of its own), with the agent shown idle by then.
  r.rt.sessions.update(r.se.id, { state: 'idle', background: false, stopAsk: { jobs: [] } });
  // The process ends with no turn in it, so only the exit can clear the question (a turn’s end would too).
  r.children[0].emit('exit', 0, null);
  r.children[0].emit('close', 0, null);
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
  assert.equal(r.store.state.sessions[r.se.id].stopAsk ?? null, null, 'its question went with the process');
});
