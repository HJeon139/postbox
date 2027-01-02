// When ps fails or runs past its limit, listProcesses gives an empty list (#1606). A real list is never empty, since ps
// lists itself, so the turn’s own Stop reads it as “can’t tell”, never as “nothing runs”: no job is left running unseen.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stopTurn } from '../server/adapters/process-group.mjs';

const CLI = 4100;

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
  assert.deepEqual(sent[0], [-CLI, 'SIGINT'], 'the CLI is asked to stop its tool shells itself');
});
