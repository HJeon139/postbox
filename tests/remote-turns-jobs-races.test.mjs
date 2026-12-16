// Background jobs left running on a host (#1614), where two things meet: a link that was down while the CLI went on, a job
// or a Stop that came as the turn ended, an answer about another turn, a host removed or restarted under them. The plain
// path is tests/remote-turns-jobs.test.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onJobs, restoreJobs } from '../server/remote/turns-jobs.mjs';
import { askStop } from '../server/remote/turns-stops.mjs';
import * as arrange from './arrange.mjs';
import { rig, settled, sleep, starts, startUp, until } from './remote-turns-helpers.mjs';
import { ALL, checks, JOB, jobs, PLAIN, replied, stopsKeeping, WAITING } from './remote-turns-jobs-rig.mjs';

test('each answer is about the jobs of its own turn on its own host, and one with no record says they’re lost, not ended', async () => {
  const r = await replied();
  await settled(r);
  clearInterval(r.rt.remote.jobTimer);
  const { turn } = jobs(r)[0].host;
  r.rt.remote.onHostMessage(r.host.id, { type: 'jobs', turn: 'another-turn', jobs: [] });
  r.rt.remote.onHostMessage('another-host', { type: 'jobs', turn: 'another-turn', jobs: [] });
  onJobs(r.rt.remote, 'another-host', turn, []);
  assert.equal(jobs(r).length, 1);
  r.rt.remote.onHostMessage(r.host.id, { type: 'error', re: 'jobs', code: 'no-jobs', turn, message: 'No record.' });
  assert.equal(checks(r).length, 1);
  assert.match(checks(r)[0].message.text, /lost track of your background job .*it may still run\. .*before you start it again/);
  r.rt.remote.close();
});

test('while the store can’t be written a job’s end waits for the next answer, and a removed agent isn’t woken', async () => {
  const r = await replied();
  await settled(r);
  clearInterval(r.rt.remote.jobTimer);
  const { turn } = jobs(r)[0].host;
  const { writable } = r.store;
  Object.defineProperty(r.store, 'writable', { value: false, configurable: true, writable: true });
  onJobs(r.rt.remote, r.host.id, turn, []);
  assert.equal(jobs(r).length, 1);
  /** @type {any} */ (r.store).writable = writable;
  arrange.setSession(r.rt, r.se().id, { retiredFork: true });
  onJobs(r.rt.remote, r.host.id, turn, []);
  assert.equal(jobs(r).length, 0);
  assert.equal(checks(r).length, 0);
  r.rt.remote.close();
});

test('after a restart a job on a host that’s gone is ended, and a closed Postbox watches nothing', async () => {
  const r = await replied();
  await settled(r);
  arrange.setSession(r.rt, r.se().id, { jobs: jobs(r).map((/** @type {any} */ j) => ({ ...j, host: { ...j.host, hostId: 'gone' } })) });
  restoreJobs(r.rt.remote);
  assert.deepEqual(jobs(r), []);
  assert.equal(r.rt.remote.jobTimer, null);
  r.rt.remote.close();
  arrange.setSession(r.rt, r.se().id, { jobs: [{ id: 'b1', kept: true, state: 'running', sessionId: r.se().id, host: { hostId: r.host.id, turn: 't' } }] });
  r.rt.remote.watchJobs();
  assert.equal(r.rt.remote.jobTimer, null);
});

/** What the CLI writes once its job ends: the end, and the start of a turn of its own to report it. */
const REPORTING = ALL.slice(WAITING.length, ALL.findIndex((l, i) => i > WAITING.length && JSON.parse(l).subtype === 'init') + 1);

test('a turn whose CLI went on while Postbox was away isn’t cut off by the old result, and its own report is the one wake', async () => {
  const r = rig({ daemon: { lines: WAITING.slice(0, -1) } });
  r.rt.sendMessage(r.t.id, { text: 'Run the tests.' });
  await until(() => jobs(r).length === 1, 'the job');
  const { turn } = starts(r.d)[0];
  r.link.connected = false;
  for (const line of [/** @type {string} */ (WAITING.at(-1)), ...REPORTING]) r.d.append(turn, line);
  r.link.reconnect();
  await until(() => !jobs(r).length, 'the job’s end to be read');
  await sleep(30);
  assert.equal(r.d.turns.get(turn).exit, null, 'the CLI runs on');
  assert.equal(r.rt.turns.size, 1);
  for (const line of ALL.slice(WAITING.length + REPORTING.length)) r.d.append(turn, line);
  r.d.end(turn);
  await settled(r);
  assert.equal(starts(r.d).length, 1);
  assert.equal(checks(r).length, 0);
  r.rt.remote.close();
});

test('a job that had just ended as the turn would be ended is left to its CLI, which reports it', async () => {
  const r = rig({ daemon: { lines: WAITING.slice(0, -1) } });
  r.rt.sendMessage(r.t.id, { text: 'Run the tests.' });
  await until(() => jobs(r).length === 1, 'the job');
  const { turn } = starts(r.d)[0];
  r.d.jobsEnded.add(JOB);
  r.d.append(turn, WAITING.at(-1));
  await until(() => stopsKeeping(r).length > 0, 'the request');
  await sleep(20);
  assert.equal(r.d.turns.get(turn).exit, null);
  for (const line of ALL.slice(WAITING.length)) r.d.append(turn, line);
  r.d.end(turn);
  await settled(r);
  assert.deepEqual(jobs(r), []);
  r.rt.remote.close();
});

test('Stop pressed as the turn ends stops its job on the host too, and nothing wakes the agent', async () => {
  const r = rig({ daemon: { lines: WAITING.slice(0, -1) } });
  r.rt.remote.jobsPollMs = 5;
  r.rt.sendMessage(r.t.id, { text: 'Run the tests.' });
  await until(() => jobs(r).length === 1, 'the job');
  // Pressed once the request has gone and before its answer is read.
  const { send } = r.link;
  r.link.send = (/** @type {any} */ m) => {
    const went = send(m);
    if (m.keep) r.rt.stop(r.se().id, { jobs: 'stop', by: 'you' });
    return went;
  };
  r.d.append(starts(r.d)[0].turn, WAITING.at(-1));
  await settled(r);
  assert.equal(r.d.jobsKept.get(JOB)?.running, false);
  assert.deepEqual(jobs(r), []);
  await sleep(30);
  assert.equal(checks(r).length, 0);
  assert.equal(starts(r.d).length, 1);
  r.rt.remote.close();
});

test('a progress step that was running when the turn ended runs on with the job, and stalls if the job ends first', async () => {
  const r = rig({ daemon: { lines: WAITING.slice(0, -1) } });
  r.rt.sendMessage(r.t.id, { text: 'Run the tests.' });
  await until(() => jobs(r).length === 1, 'the job');
  const steps = [{ id: 's1', label: 'Run the tests', state: 'running' }];
  const block = arrange.post(r.rt, r.t.id, {
    kind: 'block',
    sessionId: r.se().id,
    valid: true,
    block: { id: 'p', type: 'progress', version: 1, title: 'Tests', steps },
  });
  r.d.lines = PLAIN;
  r.d.append(starts(r.d)[0].turn, WAITING.at(-1));
  await settled(r);
  const state = () => r.store.item(r.t.id, block.id).block.steps[0].state;
  assert.equal(state(), 'running');
  await sleep(20);
  assert.equal(starts(r.d).length, 1, 'no turn to say it stalled');
  onJobs(r.rt.remote, r.host.id, jobs(r)[0].host.turn, [{ id: JOB, state: 'ended' }]);
  assert.equal(state(), 'stalled');
  r.rt.remote.close();
});

test('a Stop on the job that was lost with the link goes again, until the host says it’s gone', async () => {
  const r = await replied();
  await settled(r);
  const { send } = r.link;
  r.link.send = (/** @type {any} */ m) => m.type === 'job-stop' || send(m); // written, and lost
  await r.rt.stopJob(r.se().id, JOB);
  await sleep(20);
  assert.equal(r.d.jobsKept.get(JOB)?.running, true);
  r.link.send = send;
  await until(() => !jobs(r).length, 'the job to be gone');
  assert.equal(r.d.jobsKept.get(JOB)?.running, false);
  assert.equal(checks(r).length, 0);
  r.rt.remote.close();
});

test('a host with a job left running can’t be renamed, and removing it ends the job and lets the host go', async () => {
  const r = await replied();
  await settled(r);
  assert.throws(() => r.rt.updateHost(r.host.id, { name: 'other.example.com' }), /can’t be renamed while agents’ turns or background jobs run there/);
  await r.rt.removeHost(r.host.id);
  assert.deepEqual(jobs(r), []);
  assert.equal(r.rt.remote.jobTimer, null);
  assert.equal(r.hosts.calls.need.length, r.hosts.calls.release.length);
  assert.equal(checks(r).length, 0);
  r.rt.remote.close();
});

/** A room whose turn the host has ended, keeping its job, with the turn’s `ended` not heard here yet. */
async function keptNotEnded() {
  const r = rig({ daemon: { lines: WAITING.slice(0, -1) } });
  r.rt.remote.jobsPollMs = 5;
  r.rt.sendMessage(r.t.id, { text: 'Run the tests.' });
  await until(() => jobs(r).length === 1, 'the job');
  r.d.lines = PLAIN;
  const { emit } = r.link;
  r.link.emit = (/** @type {string} */ type, /** @type {any} */ m) => (type === 'message' && m.type === 'ended' ? true : emit.call(r.link, type, m));
  r.d.append(starts(r.d)[0].turn, WAITING.at(-1));
  await until(() => jobs(r)[0]?.kept, 'the job to be kept');
  return { r, hear: () => Object.assign(r.link, { emit }) };
}

test('Stop pressed after the host’s answer and before the turn’s end stops the job, and its end wakes no one', async () => {
  const { r, hear } = await keptNotEnded();
  r.rt.stop(r.se().id, { jobs: 'stop', by: 'you' });
  hear();
  await until(() => !jobs(r).length, 'the job to be gone');
  assert.equal(r.d.jobsKept.get(JOB)?.running, false);
  await sleep(30);
  assert.equal(checks(r).length, 0);
  assert.equal(starts(r.d).length, 1);
  r.rt.remote.close();
});

test('a job’s end isn’t heard while its turn is still open here, so a turn read again after a restart wakes once', async () => {
  const { r } = await keptNotEnded();
  r.d.jobsKept.get(JOB).running = false;
  await sleep(30);
  assert.equal(checks(r).length, 0);
  assert.equal(jobs(r).length, 1);
  // Postbox goes away before it hears the turn’s end, and starts again on the same store.
  r.rt.remote.close();
  r.d.drop();
  r.d.connect();
  const again = rig({ store: r.store, d: r.d });
  again.rt.remote.jobsPollMs = 5;
  again.rt.expireStaleJobs();
  startUp(again);
  await until(() => checks(again).length > 0, 'the wake');
  await sleep(50);
  assert.equal(checks(again).length, 1);
  again.rt.remote.close();
});

test('a stop the host never heard goes to a turn that has ended there too, for the jobs it may have left', async () => {
  const r = await replied();
  await settled(r);
  const { turn } = jobs(r)[0].host;
  arrange.setSession(r.rt, r.se().id, { jobs: [] }); // the host’s answer was lost, so nothing here knows of the job
  const { send } = r.link;
  r.link.send = () => true;
  askStop(r.rt.remote, r.se().id, r.host.id, turn);
  r.link.send = send;
  r.link.reconnect();
  await until(() => !r.rt.remote.stopping.size, 'the stop to be confirmed');
  await until(() => r.d.jobsKept.get(JOB)?.running === false, 'the job to be stopped');
  r.rt.remote.close();
});

test('steps held for a job in one thread stay held when another thread’s turn leaves one, and each stalls at the last end', async () => {
  const r = await replied();
  await settled(r);
  clearInterval(r.rt.remote.jobTimer);
  const se = r.se();
  const post = (/** @type {string} */ threadId, /** @type {string} */ id) =>
    arrange.post(r.rt, threadId, {
      kind: 'block',
      sessionId: se.id,
      valid: true,
      block: { id, type: 'progress', version: 1, title: id, steps: [{ id: 's', label: 'Run it', state: 'running' }] },
    });
  const other = r.rt.createThread({ projectId: 'p1', title: 'Other', personaIds: [] });
  const blocks = [post(r.t.id, 'one'), post(other.id, 'two')];
  const turnIn = (/** @type {string} */ threadId) => ({
    id: `tu_${threadId}`,
    sessionId: se.id,
    threadId,
    first: null,
    steps: [],
    keepJobs: new Set(),
    remote: { hostId: r.host.id, current: `ht_${threadId}` },
  });
  for (const [i, threadId] of [r.t.id, other.id].entries()) {
    const turn = turnIn(threadId);
    r.rt.recordJob(turn, { id: `j${i}`, command: 'x', state: 'running' });
    r.rt.recordJob(turn, { id: `j${i}`, kept: true, onHost: true });
  }
  const states = () => [r.t.id, other.id].map((t, i) => r.store.item(t, blocks[i].id).block.steps[0].state);
  for (const j of jobs(r).slice(0, -1)) r.rt.endJob(se.id, j.id, 'done');
  assert.deepEqual(states(), ['running', 'running']);
  r.rt.endJob(se.id, jobs(r)[0].id, 'done');
  assert.deepEqual(states(), ['stalled', 'stalled']);
  r.rt.remote.close();
});
