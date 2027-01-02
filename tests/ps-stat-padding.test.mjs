// `ps -o stat=` pads its column to four characters, on Linux (procps) and on macOS alike, so a command must be read
// after all of that padding: one that keeps it fails the `-c` match that finds a background job’s own shell (#1606).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexShellsOf } from '../server/adapters/job-shells.mjs';
import { parsePs, shellGroups, stopJobUnder, stopTurn } from '../server/adapters/process-group.mjs';
import { runsCommand } from '../shared/tool-shells.mjs';
import { fakeKill, setup } from './stop-fixture.mjs';

const CLI = 4100;
const JOB = { id: 'exec-1', command: 'cd /srv/app && npm start > server.log 2>&1' };
// As Linux’s `ps axww -o pid=,ppid=,pgid=,stat=,command=` prints it, with STAT `Ss  `, `Sl  `, `S   ` and `Ss+ `, each
// followed by the one space between columns. A login shell with a list to run stays in ps as itself, as bash -lc
// showed on macOS: `/bin/bash -lc cd /tmp && sleep 31 > a.log 2>&1`.
const LINUX = [
  '      1       0       1 Ss   /sbin/init splash',
  '   4100       1    4100 Sl   codex app-server --listen stdio://',
  '   4150    4100    4150 S    node mcp.mjs',
  '   4200    4100    4200 Ss   /bin/bash -lc cd /srv/app && npm start > server.log 2>&1',
  '   4201    4200    4200 Sl   npm start',
  '   4300    4100    4300 Ss+  /bin/bash -lc npm test',
].join('\n');

test('#1606 Linux’s padded STAT column leaves no space before a command, and still says which process leads a session', () => {
  assert.deepEqual(
    parsePs(LINUX, true).map((p) => [p.pid, p.command, p.leads]),
    [
      [1, '/sbin/init splash', true],
      [4100, 'codex app-server --listen stdio://', false],
      [4150, 'node mcp.mjs', false],
      [4200, '/bin/bash -lc cd /srv/app && npm start > server.log 2>&1', true],
      [4201, 'npm start', false],
      [4300, '/bin/bash -lc npm test', true],
    ],
  );
});

test('#1606 a macOS line gives the same command, padded or with one space after STAT', () => {
  const want = [
    { pid: 542, ppid: 1, pgid: 542, command: '/usr/libexec/UserEventAgent (System)', leads: true },
    { pid: 900, ppid: 542, pgid: 900, command: '/bin/zsh -lc sleep 9', leads: false },
  ];
  assert.deepEqual(parsePs('  542     1   542 Ss   /usr/libexec/UserEventAgent (System)\n  900   542   900 S+   /bin/zsh -lc sleep 9', true), want);
  assert.deepEqual(parsePs('  542     1   542 Ss /usr/libexec/UserEventAgent (System)\n  900   542   900 S+ /bin/zsh -lc sleep 9', true), want);
  assert.deepEqual(parsePs('  542     1   542 /usr/libexec/logd'), [{ pid: 542, ppid: 1, pgid: 542, command: '/usr/libexec/logd' }], 'without stat=');
});

test('#1606 Codex’s background job’s own Stop finds the login shell that runs it, past the padding', async () => {
  const procs = parsePs(LINUX, true);
  const shell = procs.find((p) => p.pid === 4200);
  assert.ok(shell && runsCommand(shell, JOB.command), 'its `-c` argument is the command');
  const k = fakeKill();
  const pgid = await stopJobUnder({ pid: CLI }, JOB, { kill: k.kill, list: async () => procs, find: codexShellsOf, graceMs: 1 });
  assert.equal(pgid, 4200, 'not null, which Stop reports as a process it couldn’t find');
  assert.deepEqual(k.sent, [[-4200, 'SIGINT']]);
});

test('#1606 a Codex turn stopped with its job kept keeps only that job’s shell, and kills its foreground one', async () => {
  const procs = parsePs(LINUX, true);
  assert.deepEqual(
    shellGroups(procs, CLI).map((s) => s.pgid),
    [4150, 4200, 4300],
  );
  // The CLI’s group is gone once it’s killed, so the stop ends at once.
  const k = fakeKill(new Set([-CLI]));
  const { kept, gone } = await stopTurn(
    { pid: CLI, kill: () => true },
    { keep: [JOB], exited: Promise.resolve(), kill: k.kill, list: async () => procs, find: codexShellsOf, graceMs: 1, pollMs: 1 },
  );
  await gone;
  assert.deepEqual(
    kept.map((j) => [j.id, j.groups.map((g) => g.pgid)]),
    [['exec-1', [4200]]],
  );
  assert.ok(
    k.sent.some(([p, s]) => p === -4300 && s === 'SIGKILL'),
    'the foreground `npm test` is killed',
  );
  assert.ok(!k.sent.some(([p]) => p === -4200), 'the kept job’s group is left running');
});

test('#1606 a job kept before the fix, its shell’s command recorded with the padding, is still seen running', async () => {
  const { rt, store, adapter, t, se, procs } = setup();
  let exit = () => {};
  adapter.next.push(async (c) => {
    c.activity({ id: 'tu', label: JOB.command, state: 'running', job: JOB.id });
    c.job({ ...JOB, toolUseId: 'tu', label: JOB.command, outputFile: null, state: 'running' });
    await new Promise((r) => c.signal.addEventListener('abort', r));
    c.job({ id: JOB.id, kept: true, pgid: 4200, groups: [{ pgid: 4200, command: '  /bin/bash -lc cd /srv/app && npm start > server.log 2>&1' }] });
    await new Promise((r) => {
      exit = r;
    });
  });
  rt.sendMessage(t.id, { text: 'go' });
  await new Promise((r) => setTimeout(r, 5));
  rt.stop(se.id, { jobs: 'keep', by: 'you' });
  exit();
  await new Promise((r) => setTimeout(r, 10));
  procs.push(...parsePs(LINUX, true).filter((p) => p.pgid === 4200));
  await rt.pollKept();
  assert.deepEqual(
    store.state.sessions[se.id].jobs.map((j) => `${j.id} ${j.kept}`),
    ['exec-1 true'],
    'not ended as done while its shell runs',
  );
});
