// #1975, slice 2, part 3 (server/live-wakes.mjs; designs/architecture/background-processes.md, “Shutdown and restart”
// and “When it runs out”): when Postbox ends a process that outlived its turn while its jobs run, the agent is woken
// once and told which. Through the normal turn path, with recorded streams (tests/fixtures/claude-code/, 2.1.296) played
// by a stand-in CLI that holds stdin open, and a fake kill.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wakeAfterCrash, wakeForUncommittedWork } from '../server/live-wakes.mjs';
import { settleInterrupted, stopStreaming } from '../server/restart-sweep.mjs';
import { stopTurns } from '../server/turn-stop.mjs';
import * as arrange from './arrange.mjs';
import { room, runtimeOn, sleep, until } from './live-process-room.mjs';
import { folder, opened } from './store-jsonl-fixture.mjs';

/** The agent’s waiting entries that wake it for stopped jobs. @param {any} rt @param {string} sessionId */
const wakes = (rt, sessionId) => rt.delivery.inbox(sessionId).filter((/** @type {any} */ e) => e.state === 'waiting' && e.message?.stoppedJobs);

/** background-done held after line 33: its first turn ended at its result (32), its job still running. */
async function betweenTurns() {
  const r = room(['background-done', 'block'], { pauseAfter: 33, resume: new Promise(() => {}) });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  const job = r.store.state.sessions[r.se.id].jobs?.find((/** @type {any} */ j) => j.state === 'running');
  assert.ok(job, 'its job is recorded as running');
  return { ...r, job };
}

test('#1975 a clean shutdown that stops an idle agent’s job leaves one wake, naming the job, for after the start', { timeout: 15_000 }, async () => {
  const { rt, se, job, killed } = await betweenTurns();
  await stopTurns(rt, { graceMs: 200 });
  assert.ok(killed.length > 0, 'the process was stopped');
  const [wake, ...more] = wakes(rt, se.id);
  assert.equal(more.length, 0, 'one wake');
  assert.deepEqual(wake.message.stoppedJobs, [job.id]);
  assert.match(wake.message.text, /Postbox shut down while your background work ran/);
  assert.ok(wake.message.text.includes(job.command.slice(0, 40)), 'it names the job’s command');
  wakeAfterCrash(rt);
  assert.equal(wakes(rt, se.id).length, 1, 'the start’s sweep of the same jobs makes no second');
});

test('#1975 after a crash between turns, the start leaves one wake for the jobs that were running; a turn that reopens gets none', {
  timeout: 15_000,
}, async () => {
  const { rt, se, job } = await betweenTurns();
  wakeAfterCrash(rt);
  const [wake] = wakes(rt, se.id);
  assert.deepEqual(wake?.message.stoppedJobs, [job.id]);
  assert.match(wake.message.text, /may still be running/);
  // A turn the crash cut off reopens as a resend, which tells the agent: an entry it took means no wake.
  // Held after line 28: its job recorded (22), its turn still running (result at 32).
  const other = room(['background-done'], { pauseAfter: 28, resume: new Promise(() => {}) });
  other.rt.sendMessage(other.t.id, { text: '@coder run the job in the background' });
  await until(() => other.rt.delivery.inbox(other.se.id).some((/** @type {any} */ e) => e.state === 'taken'), 'its turn took its entry');
  await until(() => other.store.state.sessions[other.se.id].jobs?.some((/** @type {any} */ j) => j.state === 'running') === true, 'its job runs');
  wakeAfterCrash(other.rt);
  assert.equal(wakes(other.rt, other.se.id).length, 0);
});

test('#1975 at the limit the process ends, and the agent is woken once and told which jobs stopped', { timeout: 15_000 }, async () => {
  // monitor held after its first result (line 80) with its Monitor listed, which gets no shell exemption.
  const env = process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
  process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = '100';
  try {
    const { rt, store, se, spawned, killed } = room(['monitor', 'block'], { pauseAfter: 80, resume: new Promise(() => {}) });
    rt.sendMessage(rt.s.sessions[se.id].threadId, { text: '@coder watch the build' });
    await until(() => killed.length > 0, 'the limit ended the process');
    await until(() => spawned.length === 2, 'a turn woke the agent');
    assert.match(spawned[1].stdin, /ran for 1 minute after your last turn with nothing new to report/);
    assert.match(spawned[1].stdin, /b8cg1m6u6: Watching: tick counter/, 'naming the Monitor’s job, as recorded');
    const jobs = store.state.sessions[se.id].jobs ?? [];
    assert.ok(!jobs.some((/** @type {any} */ j) => j.state === 'running'), 'and none still reads as running');
    await until(() => !rt.running.busy(se.id), 'and the woken turn ended');
    assert.equal(spawned.length, 2, 'woken once');
  } finally {
    if (env === undefined) delete process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
    else process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = env;
  }
});

test('#1975 a restart after a crash between turns wakes the agent exactly once, from the entry stored before it', { timeout: 20_000 }, async (t) => {
  const dir = await folder(t);
  const store = await opened(t, dir);
  const first = room(['background-done'], { pauseAfter: 33, resume: new Promise(() => {}) }, { store });
  first.rt.sendMessage(first.t.id, { text: '@coder run the job in the background' });
  await until(() => first.rt.running.executionOf(first.se.id)?.outlived === true && first.spawned[0]?.paused, 'the first turn ended with its job running');
  // The crash: Postbox never shut down. What it wrote is on disk, its job still recorded as running.
  await store.close();
  const again = await opened(t, dir);
  assert.ok(
    again.state.sessions[first.se.id].jobs?.some((/** @type {any} */ j) => j.state === 'running'),
    'the job reads as running after the load',
  );
  const next = runtimeOn(again, ['block']);
  // The start, in server/index.mjs’s order.
  settleInterrupted(next.rt);
  stopStreaming(next.rt);
  next.rt.rearmSchedules();
  next.rt.expireStalePermissions();
  next.rt.work.expireStale();
  next.rt.expireStaleJobs();
  next.rt.drainAll();
  await until(() => next.spawned.length === 1, 'the stored entry started a turn');
  assert.match(next.spawned[0].stdin, /may still be running/);
  assert.match(next.spawned[0].stdin, /Check whether each job still runs/);
  await until(() => !next.rt.running.busy(first.se.id), 'and it ended');
  await sleep(50);
  assert.equal(next.spawned.length, 1, 'exactly one turn');
});

test('#1975 a retired fork with jobs running gets no wake, and the sweep goes on past it', { timeout: 15_000 }, async () => {
  const { rt, se } = await betweenTurns();
  arrange.setSession(rt, se.id, { retiredFork: true });
  assert.doesNotThrow(() => wakeAfterCrash(rt));
  assert.equal(wakes(rt, se.id).length, 0);
});

test('wakeForUncommittedWork wakes the agent with the reason and branch, deduplicates identical waiting notices, and sends changed refusals', async () => {
  const { rt, se, t, spawned } = room(['block']);
  const turn = { sessionId: se.id, threadId: t.id, abort: new AbortController(), asked: { message: { kind: 'user', text: 'go' } } };
  const refused = [{ where: '/tmp/worktree', why: 'it isn’t on its own branch' }];
  const first = wakeForUncommittedWork(rt, turn, refused, 'postbox/pr_1-gem-pe_a');
  assert.ok(first, 'sent a wake');
  await until(() => spawned.length === 1, 'the wake started a turn');
  assert.match(spawned[0].stdin, /postbox\/pr_1-gem-pe_a/);
  assert.match(spawned[0].stdin, /it isn’t on its own branch/);
  assert.match(spawned[0].stdin, /don’t discard them or use `git stash`/);
  await until(() => !rt.running.busy(se.id), 'the woken turn ended');
  // A changed refusal during the wake turn is still sent.
  const wakeTurn = {
    sessionId: se.id,
    threadId: t.id,
    abort: new AbortController(),
    asked: { message: { kind: 'notice', text: '...', uncommittedWork: true } },
  };
  const changed = [{ where: '/tmp/worktree', why: 'a bisect is in progress there' }];
  assert.ok(wakeForUncommittedWork(rt, wakeTurn, changed, 'postbox/pr_1-gem-pe_a'), 'changed refusal during wake is sent');
  await until(() => spawned.length === 2, 'the changed refusal started a turn');
  await until(() => !rt.running.busy(se.id), 'the second woken turn ended');
  // A changed refusal while an earlier notice is waiting (e.g. aborted turn) is still sent; an identical waiting one is not.
  const aborted = new AbortController();
  aborted.abort();
  const abortedTurn = { sessionId: se.id, threadId: t.id, abort: aborted, asked: { message: { kind: 'user', text: 'go' } } };
  assert.ok(wakeForUncommittedWork(rt, abortedTurn, refused, 'postbox/pr_1-gem-pe_a'), 'queued without waking');
  assert.equal(wakeForUncommittedWork(rt, abortedTurn, refused, 'postbox/pr_1-gem-pe_a'), null, 'identical waiting notice deduplicated');
  assert.ok(wakeForUncommittedWork(rt, abortedTurn, changed, 'postbox/pr_1-gem-pe_a'), 'changed refusal while earlier notice waits is sent');
});
