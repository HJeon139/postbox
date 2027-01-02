// What the room’s agents left running, and the Stop of an agent’s own (#1606). The owner decided, 1 January 2027: any
// agent lists what the room’s agents left running and who started it; an agent stops only its own, and asks the
// owning agent about the rest (designs/architecture/background-processes.md, “Stopping a job”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { setup } from './side-threads-fixture.mjs';

const STARTED = Date.UTC(2027, 0, 1, 9, 0, 0);

/** A job record as Postbox keeps one: kept, with the process groups it runs in, unless kept is false. */
function job(se, id, { pgid = 4001, leader = 'sleep 300', kept = true, host = null, command = 'sleep 300' } = {}) {
  return {
    id,
    sessionId: se.id,
    turnId: `turn_${se.handle}`,
    threadId: se.threadId,
    itemId: null,
    toolUseId: `tu_${id}`,
    label: command,
    command,
    outputFile: null,
    startedAt: STARTED,
    state: 'running',
    ...(kept ? { kept: true, left: true, pgid, groups: [{ pgid, command: leader }] } : {}),
    ...(host ? { kept: true, host } : {}),
  };
}

/** A room with alpha and beta, fake processes, and every signal Postbox sends kept. @param {any[]} procs */
function room(procs = [{ pid: 4001, ppid: 1, pgid: 4001, command: 'sleep 300' }]) {
  const f = setup();
  /** @type {[number, string | number][]} */
  const signals = [];
  f.rt.listProcesses = async () => procs;
  f.rt.signalProcess = (pid, signal) => {
    signals.push([pid, signal]);
    return true;
  };
  const sent = () => signals.filter(([, s]) => s === 'SIGINT');
  const jobsOf = (se) => f.store.state.sessions[se.id]?.jobs ?? [];
  const tools = (se) => f.rt.toolsFor(se.id);
  return { ...f, signals, sent, jobsOf, tools };
}

test('read_jobs lists every job the conversation’s agents left running, who started each, and none of another conversation’s', async () => {
  const r = room();
  const other = r.rt.createThread({ projectId: 'p1', title: 'U', personaIds: [r.c.id] });
  const [gamma] = arrange.sessionsIn(r.rt, other.id);
  arrange.setSession(r.rt, r.alpha.id, { jobs: [job(r.alpha, 'a1'), job(r.alpha, 'a2', { pgid: 4002 })] });
  arrange.setSession(r.rt, r.beta.id, { jobs: [job(r.beta, 'b1', { kept: false, command: 'npm run check' })] });
  arrange.setSession(r.rt, gamma.id, { jobs: [job(gamma, 'g1', { pgid: 4003 })] });
  const read = await r.tools(r.alpha).read_jobs({});
  assert.equal(read.ok, true, read.message);
  const rows = read.results.jobs;
  assert.deepEqual(
    rows.map((j) => j.id),
    ['a1', 'a2', 'b1'],
  );
  const [a1, a2, b1] = rows;
  assert.deepEqual(a1, {
    id: 'a1',
    agent: '@alpha',
    yours: true,
    command: 'sleep 300',
    turn: 'turn_alpha',
    since: new Date(STARTED).toISOString(),
    where: 'this computer',
    running: true,
  });
  assert.equal(a2.running, false, 'its group is empty: it has ended, though no check has seen it yet');
  assert.deepEqual([b1.agent, b1.yours, b1.command, b1.running], ['@beta', false, 'npm run check', true]);
  assert.ok(!JSON.stringify(rows).includes('4001'), 'no process group number, to signal from a shell');
  assert.deepEqual(r.signals, []);
  await r.store.close();
});

test('read_jobs says a process that detached from its command isn’t listed, and how to look for one, whatever it lists', async () => {
  const r = room();
  const said = async () => JSON.stringify((await r.tools(r.alpha).read_jobs({})).results);
  const detached = /detached from the command.*isn’t among them.*doesn’t mean nothing runs.*`ps -eo pid,pgid,ppid,command \| grep <name>`/;
  assert.match(await said(), detached, 'an empty list');
  arrange.setSession(r.rt, r.alpha.id, { jobs: [job(r.alpha, 'a1')] });
  assert.match(await said(), detached, 'a detached process can run beside a listed job');
  r.rt.listProcesses = async () => [];
  assert.match(await said(), detached, 'and when the processes couldn’t be listed');
  await r.store.close();
});

test('stop_job stops a job of the agent’s own by its process group, and Postbox doesn’t say the person stopped it', async () => {
  const r = room();
  arrange.setSession(r.rt, r.alpha.id, { jobs: [job(r.alpha, 'a1')] });
  const answer = await r.tools(r.alpha).stop_job({ id: 'a1' });
  assert.equal(answer.ok, true, answer.message);
  assert.deepEqual(r.sent(), [[-4001, 'SIGINT']]);
  assert.deepEqual(r.jobsOf(r.alpha), []);
  assert.ok(!(r.store.state.sessions[r.alpha.id].context ?? []).some((x) => x.includes('stopped by the person')));
  await r.store.close();
});

test('stop_job from a later turn stops a job an earlier turn’s command left, as an Antigravity turn leaves one', async () => {
  // Each Antigravity turn is a process of its own, and what its command leaves is kept (agy-leftovers.mjs): it stops by
  // its group, whatever turn runs now. Its shell, the group’s leader, is gone.
  const r = room([{ pid: 4005, ppid: 1, pgid: 4001, command: 'sleep 300' }]);
  arrange.setSession(r.rt, r.alpha.id, { jobs: [job(r.alpha, 'left-4001', { leader: null })] });
  r.rt.turns.set(r.alpha.id, { id: 'turn_later', sessionId: r.alpha.id, token: 'this turn’s own' });
  const answer = await r.tools(r.alpha).stop_job({ id: 'left-4001' });
  r.rt.turns.delete(r.alpha.id);
  assert.equal(answer.ok, true, answer.message);
  assert.deepEqual(r.sent(), [[-4001, 'SIGINT']]);
  assert.deepEqual(r.jobsOf(r.alpha), []);
  await r.store.close();
});

test('stop_job refuses another agent’s job, names its owner and says to ask it, and signals nothing', async () => {
  const r = room();
  arrange.setSession(r.rt, r.beta.id, { jobs: [job(r.beta, 'b1')] });
  const answer = await r.tools(r.alpha).stop_job({ id: 'b1' });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /@beta’s/);
  assert.match(answer.message, /Ask @beta/);
  assert.deepEqual(r.signals, []);
  assert.deepEqual(
    r.jobsOf(r.beta).map((j) => j.id),
    ['b1'],
  );
  await r.store.close();
});

test('an agent that started a temporary agent can’t stop the temporary agent’s job', async () => {
  const r = room();
  const kid = r.rt.createPersona({ handle: 'kid' });
  const child = r.rt.ensureSession(r.t.id, kid.id);
  r.store.emit('persona', { ...r.store.pending.persona(kid.id), child: { by: r.alpha.id, parent: r.a.id } });
  arrange.setSession(r.rt, child.id, { jobs: [job(child, 'k1')] });
  const answer = await r.tools(r.alpha).stop_job({ id: 'k1' });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /Ask @kid/);
  assert.deepEqual(r.signals, []);
  await r.store.close();
});

test('stop_job never signals a group whose number went to another process', async () => {
  const r = room([{ pid: 4001, ppid: 1, pgid: 4001, command: 'node server.js' }]);
  arrange.setSession(r.rt, r.alpha.id, { jobs: [job(r.alpha, 'a1')] });
  const answer = await r.tools(r.alpha).stop_job({ id: 'a1' });
  assert.deepEqual(r.signals, []);
  assert.match(answer.message, /nothing of it was running/);
  await r.store.close();
});

test('stop_job refuses a job whose process group is another agent’s job too, and signals nothing', async () => {
  // Its leader gone, as an Antigravity command’s shell is, so only the record says whose the group is.
  const r = room([{ pid: 4005, ppid: 1, pgid: 4001, command: 'yes' }]);
  arrange.setSession(r.rt, r.alpha.id, { jobs: [job(r.alpha, 'left-4001', { leader: null })] });
  arrange.setSession(r.rt, r.beta.id, { jobs: [job(r.beta, 'left-4001', { leader: null, command: 'yes' })] });
  const answer = await r.tools(r.alpha).stop_job({ id: 'left-4001' });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /Ask @beta/);
  assert.deepEqual(r.signals, []);
  assert.equal(r.jobsOf(r.alpha).length, 1);
  await r.store.close();
});

test('a job that ends between read_jobs and stop_job is answered as ended, and nothing is signaled', async () => {
  const r = room();
  arrange.setSession(r.rt, r.alpha.id, { jobs: [job(r.alpha, 'a1')] });
  assert.equal((await r.tools(r.alpha).read_jobs({})).results.jobs.length, 1);
  r.rt.endJob(r.alpha.id, 'a1', 'done');
  const answer = await r.tools(r.alpha).stop_job({ id: 'a1' });
  assert.equal(answer.ok, false);
  assert.match(answer.message, /no job a1 running/);
  assert.deepEqual(r.signals, []);
  await r.store.close();
});

test('a deleted agent’s jobs end with it, leave the list, and another agent’s stop_job of one signals nothing more', async () => {
  const r = room();
  arrange.setSession(r.rt, r.beta.id, { jobs: [job(r.beta, 'b1')] });
  r.rt.deleteSession(r.beta.id);
  await new Promise((done) => setImmediate(done)); // the deletion’s stop lists the processes first
  assert.deepEqual(r.sent(), [[-4001, 'SIGINT']], 'its job ended with it');
  const byDeletion = r.signals.length;
  assert.deepEqual((await r.tools(r.alpha).read_jobs({})).results.jobs, []);
  const answer = await r.tools(r.alpha).stop_job({ id: 'b1' });
  assert.equal(answer.ok, false);
  assert.equal(r.signals.length, byDeletion);
  await r.store.close();
});

test('stop_job racing the person’s Stop signals only the job’s group, and ends the job', async () => {
  const r = room();
  arrange.setSession(r.rt, r.alpha.id, { jobs: [job(r.alpha, 'a1')] });
  const [person, agent] = await Promise.allSettled([r.rt.stopJob(r.alpha.id, 'a1'), r.tools(r.alpha).stop_job({ id: 'a1' })]);
  assert.equal(person.status, 'fulfilled');
  assert.equal(agent.status, 'fulfilled');
  assert.ok(
    r.signals.every(([pid]) => pid === -4001),
    JSON.stringify(r.signals),
  );
  assert.deepEqual(r.jobsOf(r.alpha), []);
  await r.store.close();
});

test('a job of the agent’s own on a host is stopped by its host, and another agent’s there is refused', async () => {
  const r = room();
  const host = { hostId: 'h1', turn: 'ht1' };
  arrange.setSession(r.rt, r.alpha.id, { jobs: [job(r.alpha, 'a1', { kept: false, host })] });
  arrange.setSession(r.rt, r.beta.id, { jobs: [job(r.beta, 'b1', { kept: false, host })] });
  /** @type {string[]} */
  const asked = [];
  r.rt.remote.stopHostJob = (/** @type {any} */ j) => {
    asked.push(j.id);
    return { ok: true };
  };
  assert.equal((await r.tools(r.alpha).stop_job({ id: 'a1' })).ok, true);
  assert.equal((await r.tools(r.alpha).stop_job({ id: 'b1' })).ok, false);
  assert.deepEqual(asked, ['a1']);
  assert.deepEqual(r.signals, []);
  await r.store.close();
});

test('stop_job on a job still running under the agent’s own host turn tells it to use its own tool, not to Stop itself', async () => {
  const r = room();
  arrange.setSession(r.rt, r.alpha.id, { jobs: [job(r.alpha, 'a1', { kept: false })] });
  r.rt.turns.set(r.alpha.id, { id: 'turn_alpha', remote: true });
  const out = await r.tools(r.alpha).stop_job({ id: 'a1' });
  r.rt.turns.delete(r.alpha.id);
  assert.equal(out.ok, false);
  assert.match(out.message, /your harness’s own tool/);
  assert.doesNotMatch(out.message, /Stop @alpha/);
  assert.deepEqual(r.signals, []);
  await r.store.close();
});

test('the note that a command of its own left a job running tells the agent to end it with stop_job', async () => {
  const r = room();
  const turn = { sessionId: r.alpha.id, id: 'turn_1', threadId: r.t.id, first: null, keepJobs: new Set(), keptAny: false };
  r.rt.recordJob(turn, { id: 'left-4001', toolUseId: 'x', label: 'sleep', command: 'sleep 300', state: 'running' });
  r.rt.recordJob(turn, { id: 'left-4001', kept: true, left: true, groups: [{ pgid: 4001, command: null }] });
  clearInterval(r.rt.keptPoll);
  const note = (r.store.state.sessions[r.alpha.id].context ?? []).find((x) => x.includes('job left-4001 ('));
  assert.match(note ?? '', /stop_job \{ id: "left-4001" \}/);
  await r.store.close();
});
