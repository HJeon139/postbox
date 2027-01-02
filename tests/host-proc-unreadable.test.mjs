// A host whose /proc can’t be read, such as one with an empty filesystem mounted over it: which kept jobs still run
// can’t be told then, so none reads as ended and no record of them goes (#1606).

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { tidyJobs } from '../server/remote/host/daemon-jobs.mjs';
import { listProcesses } from '../server/remote/host/proc.mjs';
import { groupsLeft, jobGroups } from '../server/remote/host/proc-jobs.mjs';
import { KEEP } from './remote-daemon-jobs-rig.mjs';
import { setup } from './remote-daemon-setup.mjs';

/** The process reading the list: the daemon, here. */
const SELF = 4000;
const stat = (/** @type {number} */ pid, /** @type {number} */ pgid, /** @type {number} */ start) =>
  `${pid} (node) S 1 ${pgid} ${pgid} 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 ${start} 0 0`;
/** @type {Record<string, string>} the daemon, and a kept job’s group 7001, whose leader started at 5 */
const FILES = { [`/proc/${SELF}/stat`]: stat(SELF, SELF, 3), '/proc/7001/stat': stat(7001, 7001, 5) };
const readFile = (/** @type {string} */ p) => {
  if (!Object.hasOwn(FILES, p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  return FILES[p];
};
/** The host’s processes, as listProcesses reads them with /proc listing these names. @param {string[]} names */
const listed = (names) => () => listProcesses({ platform: 'linux', readdir: () => names, readFile, self: SELF });
const JOB = [{ pgid: 7001, startTime: 5 }];

test('#1606 a process list that’s empty, or lacks the process reading it, isn’t the host’s: it can’t be read', () => {
  assert.deepEqual(listed([String(SELF), '7001'])(), [
    { pid: SELF, ppid: 1, pgid: SELF, startTime: 3 },
    { pid: 7001, ppid: 1, pgid: 7001, startTime: 5 },
  ]);
  assert.equal(listed([])(), null, 'an empty /proc');
  assert.equal(listed(['7001'])(), null, 'a /proc without this process');
  const ps = `    1     0     1 Fri Oct  2 08:09:08 2026\n ${SELF}     1  ${SELF} Thu Oct 22 19:03:31 2026\n`;
  assert.equal(listProcesses({ platform: 'darwin', run: () => ps, self: SELF })?.length, 2);
  assert.equal(listProcesses({ platform: 'darwin', run: () => '', self: SELF }), null, 'ps printing nothing, on macOS');
});

test('#1606 with such a list, a kept job’s groups can’t be told: not ended, and not found', () => {
  const dead = () => false;
  assert.deepEqual(groupsLeft(JOB, { list: listed([String(SELF), '7001']), dead }), JOB);
  assert.equal(groupsLeft(JOB, { list: listed([]), dead }), null);
  assert.equal(groupsLeft(JOB, { list: listed(['7001']), dead }), null);
  assert.equal(jobGroups(SELF, KEEP, { list: listed([]), command: () => '' }), null);
});

test('#1606 a record of kept jobs stays while /proc lists nothing, however old it is', async () => {
  const s = setup();
  try {
    mkdirSync(s.p.jobs, { recursive: true });
    const path = s.p.turnJobs('t1');
    writeFileSync(path, JSON.stringify({ bootId: s.state.boot, jobs: [{ id: 'b1', groups: JOB }] }));
    utimesSync(path, 1, 1);
    const d = /** @type {any} */ ({
      p: s.p,
      now: Date.now,
      settings: { logRetention: 60_000 },
      proc: { bootId: () => s.state.boot, groupsLeft: (/** @type {any} */ g) => groupsLeft(g, { list: listed([]), dead: () => false }) },
      log: () => {},
    });
    await tidyJobs(d);
    assert.ok(existsSync(path), 'its job may still run');
  } finally {
    await s.done();
  }
});
