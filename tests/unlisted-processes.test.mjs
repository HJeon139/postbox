// When ps fails or runs past its limit, listProcesses gives an empty list (#1606). A real list is never empty, since ps
// lists itself, so the turn’s own Stop and an Antigravity turn’s leftovers read it as “can’t tell”, never as “nothing
// runs”: a job is neither left running unseen nor dropped.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { commandLeftovers } from '../server/adapters/agy-leftovers.mjs';
import { stopJobUnder, stopTurn } from '../server/adapters/process-group.mjs';

const CLI = 4100;
const JOB = 4200;

test('#1606 Stop that keeps a job, with no process list, stops the turn as one that keeps none', async () => {
  const sent = /** @type {any[]} */ ([]);
  const kill = /** @type {any} */ (
    (/** @type {number} */ pid, /** @type {any} */ sig) => {
      if (sig === 0) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      sent.push([pid, sig]);
      return true;
    }
  );
  const keep = [{ id: 'job-1', command: 'npm test' }];
  const { kept, gone } = await stopTurn({ pid: CLI }, { keep, exited: Promise.resolve(), kill, list: async () => [], graceMs: 20, pollMs: 2 });
  await gone;
  assert.deepEqual(kept, [], 'no group can be told to be the job’s');
  // SIGKILL to the CLI at once would leave its tool shells, the job’s among them, running where nothing can see them.
  // On SIGINT Claude Code stops them itself (recorded at shellGroups); for Codex it’s a plain Stop.
  assert.deepEqual(sent[0], [-CLI, 'SIGINT'], 'the CLI gets a plain Stop');
});

test('#1606 a kept job’s Stop, with no process list, finds no group and signals nothing', async () => {
  const sent = /** @type {any[]} */ ([]);
  const kill = /** @type {any} */ ((/** @type {number} */ pid, /** @type {any} */ sig) => sent.push([pid, sig]));
  const pgid = await stopJobUnder({ pid: CLI }, { command: 'npm test' }, { kill, list: async () => [], graceMs: 20 });
  assert.equal(pgid, null, 'the job’s Stop says it found no group to stop');
  assert.deepEqual(sent, []);
});

test('#1606 a command’s leftover group is looked at again when the process list comes back, not dropped', async () => {
  const jobs = /** @type {any[]} */ ([]);
  let procs = /** @type {any[]} */ ([]);
  let looks = 0;
  const list = async () => {
    looks++;
    return procs;
  };
  const left = commandLeftovers({ job: (/** @type {any} */ j) => jobs.push(j) }, { list });
  const step = (/** @type {number} */ i) => ({ step_update: { tool_name: 'run_command', state: 'DONE', conversation_id: 'c0nv3rs4', step_index: i } });
  const looked = async (/** @type {number} */ n) => {
    while (looks < n) await new Promise((r) => setImmediate(r));
  };
  await writeFile(join(left.env.POSTBOX_AGY_GROUPS, 'agy-c0nv3rs4-1'), String(JOB));
  left.saw(step(1));
  await looked(1);
  procs = [
    { pid: 1, ppid: 0, pgid: 1, command: 'launchd' },
    { pid: JOB + 1, ppid: 1, pgid: JOB, command: 'sleep 600' },
  ];
  left.saw(step(2));
  await left.over();
  assert.deepEqual(
    jobs.filter((j) => j.kept).map((j) => j.groups),
    [[{ pgid: JOB, command: null }]],
    'the group still running is kept',
  );
});

test('#1606 with no process list at an Antigravity turn’s end, the log says how many commands went unread', async (t) => {
  const said = t.mock.method(console, 'error', () => {});
  const jobs = /** @type {any[]} */ ([]);
  const left = commandLeftovers({ job: (/** @type {any} */ j) => jobs.push(j) }, { list: async () => [] });
  await writeFile(join(left.env.POSTBOX_AGY_GROUPS, 'agy-c0nv3rs4-1'), String(JOB));
  await writeFile(join(left.env.POSTBOX_AGY_GROUPS, 'agy-c0nv3rs4-2'), String(JOB + 10));
  left.saw({ step_update: { tool_name: 'run_command', state: 'DONE', conversation_id: 'c0nv3rs4', step_index: 1 } });
  await left.over();
  assert.deepEqual(jobs, []);
  const lines = said.mock.calls.map((c) => String(c.arguments[0]));
  assert.equal(lines.length, 1, 'only the last look says so');
  assert.match(lines[0], /can’t tell whether 2 commands left anything running/);
});
