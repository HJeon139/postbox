// When Postbox can’t list the processes, a kept job’s end isn’t known (#1606). listProcesses gives an empty list when ps
// fails or passes its time limit, and a list ps made is never empty, since ps is in it: so an empty list stops nothing,
// ends no record and wakes no one (designs/architecture/background-processes.md, “Stopping a job”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endLeft } from '../server/kept-jobs.mjs';
import * as arrange from './arrange.mjs';
import { setup } from './side-threads-fixture.mjs';

/** What a list holds when ps could run: ps itself. */
const PS = { pid: 9001, ppid: 1, pgid: 9001, command: 'ps axww -o pid=,ppid=,pgid=,stat=,command=' };
const SLEEP = { pid: 4001, ppid: 1, pgid: 4001, command: 'sleep 300' };

/** A job its agent’s own command left running, kept in process group 4001. */
function job(se, id) {
  const j = { id, sessionId: se.id, turnId: 'turn_1', threadId: se.threadId, itemId: null, toolUseId: `tu_${id}` };
  const kept = { kept: true, left: true, pgid: 4001, groups: [{ pgid: 4001, command: 'sleep 300' }] };
  return { ...j, label: 'sleep 300', command: 'sleep 300', outputFile: null, startedAt: 0, state: 'running', ...kept };
}

/** alpha with job a1 kept, the lists Postbox reads in turn (the last one again after), and every signal and wake kept. */
function room(...lists) {
  const f = setup();
  arrange.setSession(f.rt, f.alpha.id, { jobs: [job(f.alpha, 'a1')] });
  let reads = 0;
  f.rt.listProcesses = async () => lists[Math.min(reads++, lists.length - 1)];
  /** @type {[number, string | number][]} */
  const signals = [];
  f.rt.signalProcess = (pid, signal) => signals.push([pid, signal]) > 0;
  /** @type {any[]} */
  const woke = [];
  f.rt.delivery.send = (/** @type {any} */ e) => woke.push(e);
  const jobs = () => (f.store.state.sessions[f.alpha.id]?.jobs ?? []).map((j) => `${j.id} ${j.state}`);
  return { ...f, signals, woke, jobs, reads: () => reads };
}

test('read_jobs says it can’t tell whether a kept job runs when the processes couldn’t be listed', async () => {
  const r = room([]);
  const [a1] = (await r.rt.toolsFor(r.alpha.id).read_jobs({})).results.jobs;
  assert.equal(a1.running, null);
  await r.store.close();
});

test('stop_job signals nothing, keeps the record and says to try again when the processes couldn’t be listed', async () => {
  const r = room([]);
  const answer = await r.rt.toolsFor(r.alpha.id).stop_job({ id: 'a1' });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /couldn’t list.*Try again/);
  assert.deepEqual(r.signals, []);
  assert.deepEqual(r.jobs(), ['a1 running']);
  await r.store.close();
});

test('the person’s Stop signals nothing, keeps the record and says to try again when the processes couldn’t be listed', async () => {
  const r = room([]);
  await assert.rejects(r.rt.stopJob(r.alpha.id, 'a1'), { status: 409, message: /couldn’t list.*Try again/ });
  assert.deepEqual(r.signals, []);
  assert.deepEqual(r.jobs(), ['a1 running']);
  await r.store.close();
});

test('the 5-second check ends no job and wakes no one when the processes couldn’t be listed, and ends it once they show it gone', async () => {
  const r = room([], [PS]);
  await r.rt.pollKept();
  assert.deepEqual(r.jobs(), ['a1 running']);
  assert.deepEqual(r.woke, []);
  await r.rt.pollKept();
  assert.deepEqual(r.jobs(), []);
  assert.equal(r.woke.length, 1, 'its agent is woken for the end that happened');
  clearInterval(r.rt.keptPoll);
  await r.store.close();
});

test('a shutdown that couldn’t list the processes signals nothing and keeps the job’s record', async () => {
  const r = room([]);
  r.rt.running.shuttingDown = true;
  await r.rt.stopKeptJobs([r.alpha.id], 'Postbox stopped it as it shut down.');
  assert.deepEqual(r.signals, []);
  assert.deepEqual(r.jobs(), ['a1 running']);
  assert.deepEqual(r.woke, []);
  await r.store.close();
});

test('the next start ends a job a shutdown couldn’t stop, and its wake doesn’t say Postbox stopped without shutting down', async () => {
  const r = room([]);
  r.rt.running.shuttingDown = true;
  await r.rt.stopKeptJobs([r.alpha.id], 'Postbox stopped it as it shut down.');
  r.rt.running.shuttingDown = false;
  r.rt.expireStaleJobs(); // what the next start runs, which lists nothing
  assert.deepEqual(r.jobs(), []);
  assert.equal(r.reads(), 1, 'only the shutdown read the processes');
  assert.equal(r.woke.length, 1);
  assert.doesNotMatch(r.woke[0].message.text, /without shutting down/);
  assert.match(r.woke[0].message.text, /may still be running/);
  await r.store.close();
});

test('waiting for a stopped job to go doesn’t take a list that couldn’t be read for its end', async () => {
  // A temporary agent leaving: its job is signaled, then ps fails once, then the list shows the job gone.
  const r = room([PS, SLEEP], [], [PS]);
  await endLeft(r.rt, r.alpha.id);
  assert.deepEqual(r.signals[0], [-4001, 'SIGINT']);
  assert.equal(r.reads(), 3, 'it read again after the list that couldn’t be read');
  await r.store.close();
});

test('a temporary agent leaving while the processes couldn’t be listed doesn’t wait for jobs never told to stop', async () => {
  const r = room([]);
  /** @type {string[]} */
  const logged = [];
  const error = console.error;
  console.error = (line) => logged.push(String(line));
  const began = Date.now();
  try {
    await endLeft(r.rt, r.alpha.id);
  } finally {
    console.error = error;
  }
  const waited = Date.now() - began;
  assert.deepEqual(r.signals, []);
  assert.deepEqual(logged, ['Postbox couldn’t list processes, so it didn’t stop the background job it kept running.']);
  assert.ok(waited < 1000, `it waited ${waited} ms`);
  await r.store.close();
});

/** What fn logs to console.error and console.warn, each line after its level. @param {() => Promise<any>} fn */
async function logOf(fn) {
  /** @type {string[]} */
  const logged = [];
  const was = { error: console.error, warn: console.warn };
  // Node 22, which CI runs, prints once a process its warning on t.mock.timers, through console.error: not Postbox’s.
  console.error = (line) => {
    if (!/^\(node:\d+\) ExperimentalWarning: The MockTimers API/.test(String(line))) logged.push(`error: ${line}`);
  };
  console.warn = (line) => logged.push(`warn: ${line}`);
  try {
    await fn();
  } finally {
    Object.assign(console, was);
  }
  return logged;
}

test('a shutdown whose kept job had ended by itself doesn’t wait, even when the processes can’t be listed after', async () => {
  // The job’s group is gone at the shutdown’s list, so nothing is signaled; every list after it fails.
  const r = room([PS], []);
  r.rt.running.shuttingDown = true;
  const began = Date.now();
  const logged = await logOf(() => r.rt.stopKeptJobs([r.alpha.id], 'Postbox stopped it as it shut down.'));
  const waited = Date.now() - began;
  assert.deepEqual(r.signals, []);
  assert.deepEqual(r.jobs(), [], 'it ended by itself');
  assert.deepEqual(logged, []);
  assert.equal(r.reads(), 1, 'nothing was told to stop, so it didn’t list again');
  assert.ok(waited < 1000, `it waited ${waited} ms`);
  await r.store.close();
});

test('a shutdown that stopped a kept job, then couldn’t list the processes, doesn’t say the job hadn’t ended', async (t) => {
  // Listed and signaled at the shutdown, then every list fails until the wait runs out.
  const r = room([PS, SLEEP], []);
  r.rt.running.shuttingDown = true;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let done = false;
  const logged = logOf(() => r.rt.stopKeptJobs([r.alpha.id], 'Postbox stopped it as it shut down.')).finally(() => {
    done = true;
  });
  for (let i = 0; i < 200 && !done; i++) {
    await new Promise((next) => setImmediate(next));
    t.mock.timers.tick(100);
  }
  t.mock.timers.reset();
  assert.deepEqual(r.signals[0], [-4001, 'SIGINT']);
  assert.deepEqual(await logged, ['warn: What Postbox kept running was told to stop, but Postbox couldn’t list processes to see whether it had ended.']);
  await r.store.close();
});
