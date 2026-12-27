// #2838: an answer to Stop’s ask about background jobs names the turn it asked about, and acts only while that turn
// runs. Replayed once the turn has ended, it stops nothing: not a process that replaced the turn’s, and not the turn’s own
// process running on past it. Claude Code 2.1.296 recordings (tests/fixtures/claude-code/), played by a stand-in CLI
// that holds stdin open, and a fake kill.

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
