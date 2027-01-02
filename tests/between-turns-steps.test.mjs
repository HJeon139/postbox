// #2146 (designs/architecture/background-processes.md, “Writes between turns”, “Progress steps follow the work, not the
// turn”): a progress block a background period shows holds at a turn’s end while the process’s latest
// `background_tasks_changed` snapshot lists work, and stalls, with the agent told, at the first result after which it
// lists none; at the process’s exit, in every thread a turn of it ran in but a running turn’s, which that turn’s end
// stalls. Through the normal turn path, with the real Claude Code adapter playing a hand-cut recording.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settlePeriod } from '../server/background-period.mjs';
import { between, call, HELD, progress, STREAM, SUBAGENT } from './between-turns-room.mjs';
import { until } from './live-process-room.mjs';

/**
 * STREAM with a turn the CLI starts itself while the subagent still runs, as a Monitor event’s would: the recording’s
 * job-end turn (lines 47 to 58), played after the hold and before the subagent’s end, whose snapshot still lists it.
 */
const LISTED_TURN = [...STREAM.slice(0, HELD), ...SUBAGENT.slice(46, 58), ...STREAM.slice(HELD)];

/**
 * The room between turns, with the step of a block the period showed, and what each turn’s end in the process left:
 * the step’s state, and the problems that turn’s lint turn carries to the agent. Not the lint turn’s own end.
 */
async function shownBetween() {
  const r = await between({ stream: LISTED_TURN });
  const shown = await call(r.rt, r.se.id, 'show_block', { block: progress('bk_sweep') }, r.token);
  assert.equal(shown.result?.isError, false, shown.result?.content[0].text);
  const item = r.store.items(r.t.id).find((/** @type {any} */ i) => i.kind === 'block' && i.block.id === 'bk_sweep');
  const step = () => r.store.item(r.t.id, item.id)?.block.steps[0].state;
  const ends = /** @type {{ turn: string, step: string, told: string[] }[]} */ ([]);
  const endTurn = r.rt.checks.endTurn.bind(r.rt.checks);
  r.rt.checks.endTurn = (/** @type {any} */ turn, /** @type {any} */ se, /** @type {any[]} */ took) => {
    endTurn(turn, se, took);
    if (turn.kind === 'lint') return; // the lint turn that tells the agent, in a process of its own
    const problems = r.rt.checks.lints.get(turn.id)?.problems ?? [];
    ends.push({
      turn: turn.id,
      step: step(),
      told: problems.filter((/** @type {any} */ p) => p.scope?.id === 'bk_sweep').map((/** @type {any} */ p) => p.code),
    });
  };
  r.go(); // a turn of the CLI’s own with the subagent still listed, then the subagent’s end and the turn for it
  const exited = () => until(() => !r.rt.running.executionOf(r.se.id), 'the process exited');
  return { ...r, step, ends, exited };
}

test('#2146 a step a background period showed isn’t stalled at a turn’s end while the snapshot lists the subagent', { timeout: 15_000 }, async () => {
  const { ends, exited } = await shownBetween();
  await until(() => ends.length > 0, 'a turn ended in the process with the subagent still listed');
  assert.deepEqual(ends[0].told, [], 'the agent isn’t told of it');
  assert.equal(ends[0].step, 'running', 'it holds: the work it follows runs on');
  await exited();
});

test('#2146 a step a background period showed stalls, with the agent told, at the result after which nothing is listed', { timeout: 15_000 }, async () => {
  const { ends, step, exited } = await shownBetween();
  await exited();
  assert.equal(ends.length, 2, `two turns ended in the process: ${JSON.stringify(ends)}`);
  assert.equal(ends[1].step, 'stalled', 'it stalls at that turn’s end, not later at the exit');
  assert.deepEqual(ends[1].told, ['steps-left-running'], 'and the agent is told, in that turn’s lint turn');
  assert.equal(step(), 'stalled');
});

test('#2146 a step a background period showed in another thread than the process’s first turn stalls at the exit', { timeout: 15_000 }, async () => {
  const r = await between();
  const root = r.rt.threads.addItem(r.t.id, { kind: 'user', text: 'Elsewhere.' });
  const topic = r.rt.startTopic(r.t.id, root.id).threadId;
  // As a later turn written into the process from the topic does: its end settles there, and its period opens there.
  settlePeriod(r.rt, { id: 'tu_topic', sessionId: r.se.id, threadId: topic, token: r.token }, null);
  const shown = await call(r.rt, r.se.id, 'show_block', { block: progress('bk_topic') }, r.token);
  assert.equal(shown.result?.isError, false, shown.result?.content[0].text);
  const told = /** @type {string[]} */ ([]);
  const tell = r.rt.sessions.tell.bind(r.rt.sessions);
  r.rt.sessions.tell = (/** @type {string} */ id, /** @type {string} */ text) => {
    told.push(text);
    tell(id, text);
  };
  const [child] = r.children;
  child.stdout.end();
  child.emit('exit', null, 'SIGKILL');
  child.emit('close', null, 'SIGKILL');
  await until(() => !r.rt.running.executionOf(r.se.id), 'the process exited');
  const item = r.store.items(topic).find((/** @type {any} */ i) => i.block?.id === 'bk_topic');
  assert.equal(item.block.steps[0].state, 'stalled', 'its running step stalls at the exit');
  assert.ok(
    told.some((t) => /^Your background work ended while progress steps were running:\n- Block “Sweep” \(id bk_topic\)/.test(t)),
    `and the agent is told: ${JSON.stringify(told)}`,
  );
});

test('#2146 the exit leaves a running turn’s thread to that turn: a step a period showed there isn’t stalled by the exit', { timeout: 15_000 }, async () => {
  const r = await between();
  const shown = await call(r.rt, r.se.id, 'show_block', { block: progress('bk_here') }, r.token);
  assert.equal(shown.result?.isError, false, shown.result?.content[0].text);
  const stalledAtExit = /** @type {string[]} */ ([]);
  const stallSteps = r.rt.checks.stallSteps.bind(r.rt.checks);
  r.rt.checks.stallSteps = (/** @type {any} */ scope, /** @type {any} */ se) => {
    stalledAtExit.push(scope.threadId);
    return stallSteps(scope, se);
  };
  r.rt.sendMessage(r.t.id, { text: '@coder and this' });
  await until(() => r.rt.turns.get(r.se.id)?.threadId === r.t.id, 'a turn runs in the process, in the same thread');
  const [child] = r.children;
  child.stdout.end();
  child.emit('exit', null, 'SIGKILL');
  child.emit('close', null, 'SIGKILL');
  await until(() => !r.rt.running.executionOf(r.se.id), 'the process exited');
  assert.deepEqual(stalledAtExit, [], 'the exit stalls no step in the running turn’s thread');
  await until(() => !r.rt.turns.has(r.se.id), 'the running turn ended');
  const item = r.store.items(r.t.id).find((/** @type {any} */ i) => i.block?.id === 'bk_here');
  assert.equal(item.block.steps[0].state, 'stalled', 'that turn’s end stalls it');
});
