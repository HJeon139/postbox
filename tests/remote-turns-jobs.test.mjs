// An agent on a host whose background job is still running takes new messages right away, and is woken once when the job
// ends (#1614; server/remote/turns-jobs.mjs, server/adapters/claude-host-jobs.mjs). Through the normal turn path: the
// real runtime and adapter over the fake daemon, with a recorded Claude Code run whose job outlives its reply
// (tests/fixtures/claude-code/background-done.jsonl), up to its result.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { createFakeDaemon, fixtureLines } from './fake-daemon.mjs';
import { messageOf, rig, settled, sleep, starts, startUp, until } from './remote-turns-helpers.mjs';

const ALL = fixtureLines('background-done');
/** The run up to its result: its job is listed, and nothing more comes until the job ends. */
const WAITING = ALL.slice(0, ALL.findIndex((l) => JSON.parse(l).type === 'result') + 1);
const JOB = 'by2p2pps3';
/** What a turn with no background job prints. */
const PLAIN = fixtureLines('block');

/** A room whose agent has replied on its host, with its job still running there. @param {object} [o] */
async function replied({ lines = WAITING, ...o } = {}) {
  const r = rig({ daemon: { lines, ...o } });
  r.rt.remote.jobsPollMs = 5;
  r.rt.sendMessage(r.t.id, { text: 'Run the tests.' });
  await until(() => r.store.items(r.t.id).some((/** @type {any} */ i) => i.kind === 'agent' && i.text), 'the reply');
  r.d.lines = PLAIN; // what its later turns print
  return r;
}
const jobs = (/** @type {any} */ r) => r.se().jobs ?? [];
const stopsKeeping = (/** @type {any} */ r) => r.d.received.filter((/** @type {any} */ m) => m.type === 'stop' && m.keep);
const checks = (/** @type {any} */ r) => r.rt.delivery.inbox(r.se().id).filter((/** @type {any} */ e) => e.source === 'check');

test('a message sent while an agent’s background job runs on its host starts a turn before the job ends', async () => {
  const r = await replied();
  await settled(r);
  assert.equal(r.se().state, 'idle', 'the agent is free');
  assert.equal(r.store.items(r.t.id).findLast((/** @type {any} */ i) => i.kind === 'agent').status, 'done', 'its reply finished, and wasn’t stopped');
  assert.deepEqual(
    jobs(r).map((/** @type {any} */ j) => [j.id, j.kept, j.state]),
    [[JOB, true, 'running']],
  );
  r.rt.sendMessage(r.t.id, { text: 'Which category sells most?' });
  await until(() => starts(r.d).length === 2, 'a turn for the message');
  assert.equal(r.d.jobsKept.get(JOB)?.running, true, 'while the job still runs');
  const said = messageOf(starts(r.d)[1]);
  assert.match(said, /Which category sells most\?/);
  assert.match(said, /runs on: your turn ended at your reply, and the job didn’t\. If your CLI says it was stopped/);
  r.rt.remote.close();
});

test('the job’s end wakes its agent once, with the job and where its output is', async () => {
  const r = await replied();
  await settled(r);
  r.d.jobsKept.get(JOB).running = false;
  await until(() => starts(r.d).length === 2, 'the wake’s turn');
  await sleep(40); // several more polls
  assert.equal(starts(r.d).length, 2);
  assert.equal(checks(r).length, 1);
  assert.deepEqual(
    jobs(r).filter((/** @type {any} */ j) => j.kept),
    [],
  );
  const said = messageOf(starts(r.d)[1]);
  assert.match(said, /Your background job by2p2pps3 .* has ended\. .*Its output is in \S+\. Read it, and finish what you left/);
  assert.equal(said.split('has ended').length, 2, 'told once, not also as a note');
  r.rt.remote.close();
});

test('a job that ended while Postbox was disconnected is found at the next welcome, and wakes its agent once', async () => {
  const r = await replied();
  await settled(r);
  r.link.connected = false;
  r.d.jobsKept.get(JOB).running = false;
  await sleep(30);
  assert.equal(checks(r).length, 0, 'nothing is known while it’s away');
  assert.equal(jobs(r).length, 1);
  r.link.reconnect();
  await until(() => starts(r.d).length === 2, 'the wake’s turn');
  assert.equal(checks(r).length, 1);
  r.rt.remote.close();
});

test('a job that ended while Postbox was down wakes its agent once after the restart', async () => {
  const store = new Store(null);
  const d = createFakeDaemon({ autoEnd: false, lines: WAITING });
  const first = rig({ store, d });
  first.rt.sendMessage(first.t.id, { text: 'Run the tests.' });
  await until(() => jobs(first).some((/** @type {any} */ j) => j.kept), 'the job to be kept');
  await settled(first);
  first.rt.remote.close();
  d.lines = PLAIN;
  d.jobsKept.get(JOB).running = false;
  d.drop();
  d.connect();
  const r = rig({ store, d });
  r.rt.remote.jobsPollMs = 5;
  r.rt.expireStaleJobs();
  assert.equal(jobs(r).length, 1, 'a job on a host isn’t expired by a restart here');
  startUp(r);
  await until(() => checks(r).length === 1, 'the wake');
  await sleep(40);
  assert.equal(checks(r).length, 1);
  r.rt.remote.close();
});

test('a host whose Postbox can’t keep jobs waits for them, as before', async () => {
  const r = await replied({ keepsJobs: false });
  await sleep(40);
  assert.deepEqual(stopsKeeping(r), []);
  assert.equal(r.rt.turns.size, 1);
  assert.doesNotMatch(starts(r.d)[0].argv.join(' '), /Background work is fine/);
  r.rt.remote.close();
});

/** The recorded run with its task changed into something that can’t outlive the CLI. @param {(e: any) => void} change */
const changed = (change) =>
  WAITING.map((l) => {
    const e = JSON.parse(l);
    change(e);
    return JSON.stringify(e);
  });

for (const [what, change] of /** @type {[string, (e: any) => void][]} */ ([
  ['a background subagent', (e) => e.subtype === 'background_tasks_changed' && e.tasks.push({ task_id: 'a1', task_type: 'local_agent' })],
  [
    'a Monitor',
    (e) => {
      for (const c of e.type === 'assistant' ? e.message.content : []) if (c.type === 'tool_use') c.name = 'Monitor';
    },
  ],
  ['a subagent’s own task', (e) => e.subtype === 'background_tasks_changed' && Object.assign(e, { waiting_task_ids: ['w1'] })],
  ['a failed result', (e) => e.type === 'result' && Object.assign(e, { is_error: true })],
]))
  test(`with ${what}, the turn isn’t ended: stopping the CLI would lose its work`, async () => {
    const r = await replied({ lines: changed(change) });
    await sleep(40);
    assert.deepEqual(stopsKeeping(r), []);
    assert.equal(r.rt.turns.size, 1);
    r.rt.remote.close();
  });

test('the person’s Stop on the job stops it on the host and wakes no one', async () => {
  const r = await replied();
  await settled(r);
  await r.rt.stopJob(r.se().id, JOB);
  await until(() => !jobs(r).length, 'the job to be gone');
  assert.ok(r.d.received.some((/** @type {any} */ m) => m.type === 'job-stop' && m.job === JOB));
  await sleep(30);
  assert.equal(checks(r).length, 0);
  assert.equal(starts(r.d).length, 1);
  r.rt.remote.close();
});

test('deleting the agent’s session stops its job on the host, and lets the host go', async () => {
  const r = await replied();
  await settled(r);
  const needed = r.hosts.calls.need.length - r.hosts.calls.release.length;
  assert.equal(needed, 1, 'the host stays connected for the job');
  r.rt.deleteSession(r.se().id);
  await until(() => r.d.received.some((/** @type {any} */ m) => m.type === 'job-stop'), 'the job’s stop');
  assert.equal(r.hosts.calls.need.length, r.hosts.calls.release.length);
  r.rt.remote.close();
});

test('a turn with no background job ends as it did, and asks the host to keep nothing', async () => {
  const r = rig({ daemon: { lines: PLAIN, autoEnd: true } });
  r.rt.sendMessage(r.t.id, { text: 'hi' });
  await until(() => starts(r.d).length === 1, 'the turn');
  await settled(r);
  assert.deepEqual(stopsKeeping(r), []);
  r.rt.remote.close();
});
