// #2838: an answer to Stop’s ask about background jobs names the turn it asked about, and acts only while that turn
// runs. Replayed once the turn has ended, it stops nothing: not a process that replaced the turn’s, and not the turn’s own
// process running on past it. Claude Code 2.1.296 recordings (tests/fixtures/claude-code/), played by a stand-in CLI
// that holds stdin open, and a fake kill. #2846: the idle Stop’s question acts only while its process is still idle.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './claude-stdin-fixture.mjs';
import { room, until } from './live-process-room.mjs';

// background-done’s job starts (21–22) and its first turn ends (32). Cut there, the process runs on with the job.
const JOB_RUNNING = 22;
const firstTurn = () => fixture('background-done').slice(0, 32);

/**
 * @coder’s first turn held with its background job running, and Stop’s ask about it.
 * @param {any[] | string} first  the first process’s recording @param {any[] | string} next  the next one’s
 */
async function askedInTurn(first, next) {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([first, next], { pauseAfter: JOB_RUNNING, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.turns.has(r.se.id) && r.spawned[0]?.paused, 'the first turn runs, its job started');
  const turnId = r.rt.turns.get(r.se.id).id;
  const asked = r.rt.requestStop(r.se.id, {});
  assert.equal(asked.ask?.turnId, turnId, 'Stop asks about the turn’s job');
  return { ...r, go, turnId };
}

/** Nothing was stopped: the answer says the turn ended, and the process runs on. @param {any} r @param {any} answer @param {any} execution */
function stoppedNothing(r, answer, execution) {
  assert.deepEqual(answer, { stopped: false, ended: true }, 'the answer finds its turn ended');
  assert.deepEqual(r.killed, [], 'no process got a signal');
  assert.equal(r.rt.running.executionOf(r.se.id), execution, 'the process is still the live one');
  assert.ok(!execution.retiring, 'and isn’t retiring');
  assert.notEqual(r.store.state.sessions[r.se.id].state, 'stopping');
}

for (const jobs of /** @type {const} */ (['stop', 'keep']))
  test(`#2838 an answer (${jobs}) replayed after its turn and process ended doesn’t stop the process that replaced them`, { timeout: 20_000 }, async () => {
    const r = await askedInTurn('background-done', firstTurn());
    const first = r.rt.running.executionOf(r.se.id);
    r.go(); // the turn ends, the job ends, the CLI reports it, and the process exits
    await until(() => r.rt.running.executionOf(r.se.id) === undefined && !r.rt.running.busy(r.se.id), 'the first process exited');
    r.rt.sendMessage(r.t.id, { text: '@coder run another job in the background' });
    await until(
      () => r.spawned.length === 2 && r.rt.running.executionOf(r.se.id)?.outlived === true && !r.rt.turns.has(r.se.id),
      'a new process runs on past its own turn, its job running',
    );
    const replacement = r.rt.running.executionOf(r.se.id);
    assert.notEqual(replacement, first);
    stoppedNothing(r, r.rt.requestStop(r.se.id, { jobs, turnId: r.turnId }), replacement);
  });

test('#2838 an answer replayed after its turn ended doesn’t stop the turn’s own process running on past it', { timeout: 20_000 }, async () => {
  const r = await askedInTurn(firstTurn(), 'block');
  const execution = r.rt.running.executionOf(r.se.id);
  r.go();
  await until(() => !r.rt.turns.has(r.se.id) && execution.outlived === true, 'the turn ended, its process running on with the job');
  stoppedNothing(r, r.rt.requestStop(r.se.id, { jobs: 'stop', turnId: r.turnId }), execution);
});

// #2846: the idle Stop’s question, about a process that ran on past its turn, names that turn (idleAfter). Its answer
// stops nothing once a turn has started in the process since, running or ended.
const FIRST_TURN = 32; // background-done: the first turn’s result, its job still running
/** The first turn, then the CLI’s own next turn in the same process, with the job’s end left out. @param {number} end */
const thenTurn = (end) => [...fixture('background-done').slice(0, FIRST_TURN), ...fixture('background-done').slice(35, end)];

/** @coder idle, its process held running on past its first turn with the job, and the idle Stop’s question. @param {any[]} stream */
async function askedIdle(stream) {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([stream, 'block'], { pauseAfter: FIRST_TURN, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  const execution = () => r.rt.running.executionOf(r.se.id);
  await until(() => r.spawned[0]?.paused && execution()?.outlived === true && !r.rt.turns.has(r.se.id), 'idle, the process running on with the job');
  const { ask } = r.rt.requestStop(r.se.id, {});
  assert.ok(ask, 'the idle Stop asks');
  /** What the page sends back (app/js/thread.mjs, stopAskRow). @param {'stop' | 'keep'} jobs */
  const answer = (jobs) => r.rt.requestStop(r.se.id, { jobs, turnId: ask.turnId, idleAfter: ask.idleAfter });
  return { ...r, go, ask, execution: execution(), answer };
}

for (const jobs of /** @type {const} */ (['stop', 'keep']))
  test(`#2846 the idle Stop’s question answered (${jobs}) once a new turn runs in its process stops nothing`, { timeout: 20_000 }, async () => {
    const r = await askedIdle(thenTurn(50)); // the new turn never reaches its result
    r.go();
    await until(() => r.rt.turns.has(r.se.id), 'the CLI opens a new turn in the same process');
    const turn = r.rt.turns.get(r.se.id);
    stoppedNothing(r, r.answer(jobs), r.execution);
    assert.equal(r.rt.turns.get(r.se.id), turn, 'the new turn runs on');
    assert.ok(!turn.closed);
    assert.equal(r.store.pending.session(r.se.id).stopAsk, null, 'the question it answered goes');
  });

test('#2846 the idle Stop’s question answered once a new turn has run and ended in its process stops nothing', { timeout: 20_000 }, async () => {
  const r = await askedIdle(thenTurn(65)); // the new turn ends, and the process runs on with the job
  const first = r.execution.asker;
  r.go();
  await until(() => !r.spawned[0]?.paused && r.execution.asker !== first && !r.rt.turns.has(r.se.id), 'a new turn ran and ended in the process');
  stoppedNothing(r, r.answer('stop'), r.execution);
});

test('#2846 the idle Stop’s question answered while its process is still idle stops it', { timeout: 20_000 }, async () => {
  const r = await askedIdle(thenTurn(50));
  assert.equal(r.ask.idleAfter, r.execution.asker.id, 'its question names the process’s last turn');
  assert.deepEqual(r.answer('keep'), { stopped: true });
  assert.ok(r.execution.retiring, 'the process is retiring');
});

test('#2846 the idle Stop of a process being retired, its job still running, asks nothing', { timeout: 20_000 }, async () => {
  const r = await askedIdle(thenTurn(50));
  r.rt.sessions.update(r.se.id, { stopAsk: null });
  // Retired, as Send now, the run clock or an outage retires it: it has no last turn to name, so a question about it
  // couldn’t be held to it, and an answer that came after a new turn started would stop that turn.
  r.rt.running.retire(r.se.id);
  const answer = r.rt.requestStop(r.se.id, {});
  assert.equal(answer.ask, undefined, 'no question');
  assert.deepEqual(answer, { stopped: false }, 'as a plain Stop does there');
  assert.equal(r.store.pending.session(r.se.id).stopAsk, null);
  assert.deepEqual(r.killed, [], 'no process got a signal');
});
