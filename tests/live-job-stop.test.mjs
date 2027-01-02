// A background job from an earlier turn, still running under the Claude Code process that outlived that turn, stopped
// from a later turn of the same process (#1606; designs/architecture/background-processes.md, “Stopping a job”): by its
// agent’s stop_job, or by the person’s Stop while the agent works. Through the real adapter, playing delivery-routes’
// scenarioa-prime-framing1-plain-postresult (2.1.296), in which a message enters the process while its job runs.
// Only the job’s own tool shell, under that process, gets a signal; a turn in another process, or a process being
// ended, is refused, and nothing is signaled.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import * as arrange from './arrange.mjs';
import { JOB, leftRunning } from './codex-live-room.mjs';
import { idleProcess, lines } from './live-admission-room.mjs';
import { until } from './live-process-room.mjs';

/** The CLI’s pid in live-process-room, the job’s tool shell under it, and a shell running the same command elsewhere. */
const CLI = 424_200;
const SHELL = 5001;
const ELSEWHERE = 6001;
const PROCS = [
  { pid: CLI, ppid: 1, pgid: CLI, command: 'claude -p' },
  { pid: SHELL, ppid: CLI, pgid: SHELL, command: '/bin/zsh -c sleep 10' },
  { pid: SHELL + 1, ppid: SHELL, pgid: SHELL, command: 'sleep 10' },
  { pid: ELSEWHERE, ppid: 1, pgid: ELSEWHERE, command: '/bin/zsh -c sleep 10' },
];

/** The process outlived its first turn with the job running, and the adapter lists PROCS. */
async function idleWithJob() {
  const r = await idleProcess();
  r.procs.push(...PROCS);
  const job = r.store.state.sessions[r.se.id].jobs.find((/** @type {any} */ j) => j.state === 'running');
  assert.equal(job?.command, 'sleep 10', 'the recording’s job runs, from the first turn');
  const sent = () => r.killed.filter(([, sig]) => sig === 'SIGINT').map(([pid]) => pid);
  return { ...r, job, sent };
}

/** A later turn runs in the same process: the person’s message was written into it. @param {any} r */
async function laterTurn(r) {
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'Please stop your sleep job.' });
  await until(() => lines(r.spawned[0]).length === 2 && r.rt.turns.has(r.se.id), 'the message entered the running process as a turn');
  const turn = r.rt.turns.get(r.se.id);
  assert.notEqual(turn.id, r.job.turnId, 'a later turn than the job’s');
  assert.equal(turn.token, r.rt.running.executionOf(r.se.id).token, 'in the same process');
  return turn;
}

/** The agent’s stop_job, with its turn’s token. @param {any} r @param {string} token */
async function stopJobTool(r, token) {
  const res = await handleMcp(r.rt, r.se.id, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'stop_job', arguments: { id: r.job.id } } }, token);
  return res.result.content[0].text;
}

/** Lets the stand-in CLI finish, so the test leaves nothing running. @param {any} r */
async function finish(r) {
  r.go();
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
}

test('#1606 an agent’s stop_job from a later turn of its process stops its job from an earlier turn, and nothing else', { timeout: 15_000 }, async () => {
  const r = await idleWithJob();
  const turn = await laterTurn(r);
  const text = await stopJobTool(r, turn.token);
  assert.match(text, /Postbox is stopping job/);
  assert.deepEqual(r.sent(), [-SHELL], 'only the job’s tool shell’s group, under the process it runs in');
  await finish(r);
});

test('#1606 the person’s Stop of that job while the agent works stops it, and signals nothing else', { timeout: 15_000 }, async () => {
  const r = await idleWithJob();
  await laterTurn(r);
  assert.deepEqual(await r.rt.stopJob(r.se.id, r.job.id), { ok: true });
  assert.deepEqual(r.sent(), [-SHELL]);
  await finish(r);
});

test('#1606 a job started in a later turn of the process stops from that turn too', { timeout: 15_000 }, async () => {
  const r = await idleWithJob();
  const turn = await laterTurn(r);
  // The process’s later turns hand over no controls of their own (claude-live.mjs, admit): the process’s reach it.
  arrange.setSession(r.rt, r.se.id, { jobs: [{ ...r.job, turnId: turn.id }] });
  assert.match(await stopJobTool(r, turn.token), /Postbox is stopping job/);
  assert.deepEqual(r.sent(), [-SHELL]);
  await finish(r);
});

test('#1606 a turn running in another process can’t reach the job, and nothing is signaled', { timeout: 15_000 }, async () => {
  const r = await idleWithJob();
  // A turn holding another process’s token, as one that opened a process of its own would.
  r.rt.turns.set(r.se.id, { id: 'turn_elsewhere', sessionId: r.se.id, token: 'another process’s' });
  await assert.rejects(r.rt.stopJob(r.se.id, r.job.id), /can’t reach that job’s process/);
  await assert.rejects(r.rt.stopJob(r.se.id, r.job.id, 'agent'), /your harness’s own tool/);
  r.rt.turns.delete(r.se.id);
  assert.deepEqual(r.killed, []);
  await finish(r);
});

test('#1606 a process being ended can’t be reached from its later turn, and nothing is signaled', { timeout: 15_000 }, async () => {
  const r = await idleWithJob();
  const turn = await laterTurn(r);
  r.rt.running.retire(r.se.id); // Postbox has decided to end it, as the limit does (live-process.mjs, retire)
  await assert.rejects(r.rt.stopJob(r.se.id, r.job.id), /can’t reach that job’s process/);
  assert.equal(turn.token, r.rt.running.executionOf(r.se.id).token);
  assert.deepEqual(r.killed, []);
  await finish(r);
});

test('#1606 on Codex, stop_job and the person’s Stop from a later turn in the app-server reach its command, and only it', { timeout: 15_000 }, async () => {
  // The recording’s second turn plays only as far as its start, so it still runs (codex-live-room.mjs, secondWaits).
  const r = await leftRunning({ secondWaits: true });
  r.rt.sendMessage(r.t.id, { text: '@gpt stop your job' });
  await until(() => r.starts(r.servers[0]).length === 2 && r.rt.turns.has(r.se.id), 'a later turn runs in the app-server');
  const turn = r.rt.turns.get(r.se.id);
  assert.equal(turn.token, r.rt.running.executionOf(r.se.id).token, 'in the same process');
  assert.deepEqual(await r.rt.stopJob(r.se.id, JOB), { ok: true });
  assert.deepEqual(r.killed, [[-700, 'SIGINT']], 'the command’s own group, under the app-server');
  r.killed.length = 0;
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'stop_job', arguments: { id: JOB } } };
  assert.match((await handleMcp(r.rt, r.se.id, call, turn.token)).result.content[0].text, /Postbox is stopping job/);
  assert.deepEqual(r.killed, [[-700, 'SIGINT']]);
});

/** A second Codex job from the same turn, whose command no shell under the app-server runs. @param {any} r */
function goneJob(r) {
  const jobs = r.store.state.sessions[r.se.id].jobs;
  const orig = jobs.find((/** @type {any} */ j) => j.id === JOB);
  arrange.setSession(r.rt, r.se.id, { jobs: [...jobs, { ...orig, id: 'exec-9', command: './gone.sh > out.log 2>&1' }] });
}

test('#1606 stop_job of a Codex job whose shell is gone signals nothing else', { timeout: 15_000 }, async () => {
  const r = await leftRunning({ secondWaits: true });
  r.rt.sendMessage(r.t.id, { text: '@gpt stop your job' });
  await until(() => r.starts(r.servers[0]).length === 2 && r.rt.turns.has(r.se.id), 'a later turn runs in the app-server');
  const turn = r.rt.turns.get(r.se.id);
  goneJob(r);
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'stop_job', arguments: { id: 'exec-9' } } };
  const said = (await handleMcp(r.rt, r.se.id, call, turn.token)).result.content[0].text;
  assert.deepEqual(r.killed, [], 'not the one other command under the app-server, which is another job’s');
  assert.match(said, /couldn’t find that job’s process/);
});

test('#1606 the person’s Stop of a Codex job whose shell is gone, with no turn running, signals nothing else', { timeout: 15_000 }, async () => {
  const r = await leftRunning();
  assert.equal(r.rt.turns.has(r.se.id), false, 'no turn runs');
  goneJob(r);
  const stopped = await r.rt.stopJob(r.se.id, 'exec-9').catch((/** @type {any} */ e) => e);
  assert.deepEqual(r.killed, []);
  assert.match(String(stopped?.message), /couldn’t find that job’s process/);
});
