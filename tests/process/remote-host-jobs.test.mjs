// Finding and following a background job’s process groups on a host (server/remote/host/proc-jobs.mjs, #1614) with real
// processes, shaped as Claude Code leaves them: a leader with two tool shells in sessions of their own, one of which
// runs its command in a group under it. Each is killed by its own group, whatever the test does.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { groupsLeft, jobGroups } from '../../server/remote/host/proc-jobs.mjs';
import { signalGroupId } from '../../shared/signal-group.mjs';

const kill = (/** @type {number} */ pgid) => {
  try {
    signalGroupId(pgid, 'SIGKILL', process.kill);
  } catch {}
};
/** A tool shell as Claude Code starts one: what it runs is in its command line, quoted after eval. */
const shell = (/** @type {string} */ command, /** @type {string} */ body) =>
  `require('node:child_process').spawn('bash', ['-c', ${JSON.stringify(`: eval '${command}'\n${body}`)}], { detached: true, stdio: 'ignore' });`;

test('a job is its shell’s group and the group under it, outlives its CLI, and has ended once both are gone', { timeout: 30_000 }, async () => {
  const cli = spawn(
    process.execPath,
    ['-e', `${shell('npm test', 'set -m; sleep 60 & wait')}${shell('npm run dev', 'sleep 60; true')}setInterval(() => {}, 1000);`],
    { detached: true, stdio: 'ignore' },
  );
  const pgid = /** @type {number} */ (cli.pid);
  /** @type {any[]} */
  let jobs = [];
  try {
    const want = [
      { id: 'b1', command: 'npm test' },
      { id: 'b2', command: 'npm run dev' },
    ];
    for (let i = 0; i < 100 && !(jobs[0]?.groups.length === 2 && jobs[1]?.groups.length === 1); i++) {
      await sleep(50);
      jobs = jobGroups(pgid, want) ?? [];
    }
    assert.deepEqual(
      jobs.map((j) => [j.id, j.groups.length]),
      [
        ['b1', 2],
        ['b2', 1],
      ],
    );
    // A job no shell matches may be any of those no other job is, so it keeps them all.
    const unsure = jobGroups(pgid, [{ id: 'b3', command: 'something else' }, want[1]]);
    assert.deepEqual(unsure?.[0].groups.length, 2);

    kill(pgid);
    await new Promise((r) => cli.once('exit', r));
    assert.equal(groupsLeft(jobs[0].groups)?.length, 2, 'the job runs on without its CLI');
    for (const g of jobs[0].groups) kill(g.pgid);
    for (let i = 0; i < 100 && groupsLeft(jobs[0].groups)?.length; i++) await sleep(50);
    assert.deepEqual(groupsLeft(jobs[0].groups), []);
    assert.equal(groupsLeft(jobs[1].groups)?.length, 1, 'the other job is untouched');
    // One whose only process has exited and waits to be reaped has ended.
    assert.deepEqual(groupsLeft(jobs[1].groups, { dead: () => true }), []);
    // The same group id led by a process that started at another time isn’t the job’s.
    assert.deepEqual(groupsLeft([{ ...jobs[1].groups[0], startTime: 1 }]), []);
  } finally {
    kill(pgid);
    for (const j of jobs) for (const g of j.groups) kill(g.pgid);
  }
});
