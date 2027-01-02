// Which Codex shell is a job’s when another job’s shell also matches its words (server/adapters/job-shells.mjs, #1606):
// the one that runs its command exactly, or none.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexCommandsOf, codexShellsOf } from '../server/adapters/job-shells.mjs';
import { parsePs, stopJobUnder, stopTurn } from '../server/adapters/process-group.mjs';

const CLI = 515_100;
const own = (/** @type {number} */ pid, /** @type {string} */ command) => ({ pid, ppid: CLI, pgid: pid, command, leads: true });
const FIRST = { id: 'exec-45', command: 'sleep 45; true' };
const SECOND = { id: 'exec-46', command: 'sleep 46; true' };
// As ps shows Codex’s shells, the second job’s listed first: each ends in ` true`, the first job’s last words.
const PS = [
  { pid: CLI, ppid: 1, pgid: CLI, command: 'codex app-server --listen stdio://', leads: true },
  own(746, '/bin/zsh -lc sleep 46; true'),
  own(745, '/bin/zsh -lc sleep 45; true'),
];

/** A kill that records each signal, and whose CLI group is gone once signaled. */
function recorder() {
  const killed = /** @type {any[]} */ ([]);
  let up = true;
  const kill = /** @type {any} */ (
    (/** @type {number} */ pid, /** @type {any} */ sig) => {
      if (sig === 0 && pid === -CLI && !up) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      if (sig !== 0) killed.push([pid, sig]);
      if (pid === -CLI && sig !== 0) up = false;
      return true;
    }
  );
  return { killed, kill };
}

test('#1606 a Codex job’s own Stop signals the shell that runs its command, not another job’s listed first', async () => {
  const { killed, kill } = recorder();
  assert.equal(await stopJobUnder({ pid: CLI }, FIRST, { kill, list: async () => PS, find: codexCommandsOf }), 745);
  assert.deepEqual(killed, [[-745, 'SIGINT']]);
});

test('#1606 once a Codex job’s shell is gone, its Stop signals nothing, not another job’s shell that ends in its words', async () => {
  const { killed, kill } = recorder();
  const list = async () => PS.filter((p) => p.pid !== 745);
  assert.equal(await stopJobUnder({ pid: CLI }, FIRST, { kill, list, find: codexCommandsOf }), null);
  assert.deepEqual(killed, []);
});

test('#1606 of two Codex shells that match a job’s words equally, its Stop takes neither', async () => {
  const { killed, kill } = recorder();
  const list = async () => [PS[0], own(700, '/bin/sh ./j.sh'), own(710, '/bin/sh ./j.sh')];
  assert.equal(await stopJobUnder({ pid: CLI }, { command: './j.sh > a.log 2>&1' }, { kill, list, find: codexCommandsOf }), null);
  assert.deepEqual(killed, []);
  const two = [
    { id: 'a', command: './j.sh > a.log 2>&1' },
    { id: 'b', command: './j.sh > b.log 2>&1' },
  ];
  const { found } = codexShellsOf((await list()).slice(1), two);
  assert.deepEqual(
    found.map((f) => f.shell),
    [null, null],
    'nor does a turn’s Stop that keeps both: each is kept with both groups',
  );
  const one = codexShellsOf([own(700, '/bin/sh ./j.sh')], two).found;
  assert.deepEqual(
    one.map((f) => f.shell),
    [null, null],
    'and one shell that matches both jobs’ words is neither’s',
  );
});

test('#1606 a turn’s Stop that keeps both Codex jobs keeps each one’s own group', async () => {
  const { killed, kill } = recorder();
  const { kept, gone } = await stopTurn({ pid: CLI }, { keep: [FIRST, SECOND], exited: Promise.resolve(), kill, list: async () => PS, find: codexShellsOf });
  await gone;
  assert.deepEqual(
    kept.map((k) => [k.id, k.pgid]),
    [
      ['exec-45', 745],
      ['exec-46', 746],
    ],
  );
  assert.deepEqual(killed, [[-CLI, 'SIGKILL']]);
});

test('#1606 from ps as it prints, STAT padded to four, a Codex job’s own Stop still signals the shell that runs it exactly', async () => {
  // `ps axww -o pid=,ppid=,pgid=,stat=,command=` on macOS: `Ss` and the two spaces that pad it, then the column’s space.
  const text = [
    ` ${CLI}     1 ${CLI} Ss   codex app-server --listen stdio://`,
    `   746 ${CLI}   746 Ss   /bin/zsh -lc sleep 46; true`,
    `   745 ${CLI}   745 Ss   /bin/zsh -lc sleep 45; true`,
  ].join('\n');
  const { killed, kill } = recorder();
  assert.equal(await stopJobUnder({ pid: CLI }, FIRST, { kill, list: async () => parsePs(text, true), find: codexCommandsOf }), 745);
  assert.deepEqual(killed, [[-745, 'SIGINT']]);
});

/** A job’s own Stop, with codexCommandsOf and every job the agent has running, as codex-live.mjs passes them. @param {any[]} procs @param {any} job @param {any[]} jobs */
async function stopOne(procs, job, jobs) {
  const { killed, kill } = recorder();
  const pgid = await stopJobUnder({ pid: CLI }, job, { kill, list: async () => [PS[0], ...procs], find: codexCommandsOf, jobs });
  return { pgid, killed };
}

test('#1606 a Codex job’s own Stop takes no other job’s shell as the one group left', async () => {
  const gone = { id: 'exec-45', command: 'sleep 45; true' };
  const script = { id: 'exec-j', command: './j.sh > j.log 2>&1' };
  assert.deepEqual(await stopOne([own(700, '/bin/sh ./j.sh')], gone, [gone, script]), { pgid: null, killed: [] });
});

test('#1606 of two Codex jobs whose one shell left matches both, neither’s Stop signals it', async () => {
  const a = { id: 'a', command: './j.sh > a.log 2>&1' };
  const b = { id: 'b', command: './j.sh > b.log 2>&1' };
  assert.deepEqual(await stopOne([own(700, '/bin/sh ./j.sh')], a, [a, b]), { pgid: null, killed: [] });
  assert.deepEqual(await stopOne([own(700, '/bin/sh ./j.sh')], b, [a, b]), { pgid: null, killed: [] });
});

test('#1606 a Codex job whose words ps doesn’t show is kept beside a job whose shell runs its command exactly, but its own Stop can’t tell', async () => {
  const hidden = { id: 'exec-npm', command: 'npm start > s.log 2>&1' };
  const procs = [own(745, '/bin/zsh -lc sleep 45; true'), own(800, 'node /usr/local/bin/npm start')];
  assert.deepEqual(await keepTurn([FIRST, hidden], procs), {
    kept: [
      ['exec-45', [745]],
      ['exec-npm', [800]],
    ],
    killed: [[-CLI, 'SIGKILL']],
  });
  // The one group left may be a foreground call, which is no job, so a job’s own Stop never takes it.
  assert.deepEqual(await stopOne(procs, hidden, [FIRST, hidden]), { pgid: null, killed: [] });
  assert.deepEqual(await stopOne(procs, FIRST, [FIRST, hidden]), { pgid: 745, killed: [[-745, 'SIGINT']] });
});

test('#1606 a turn’s Stop that keeps two Codex jobs it can’t tell apart still kills the foreground shell beside them', async () => {
  const { killed, kill } = recorder();
  const keep = [
    { id: 'a', command: './j.sh > a.log 2>&1' },
    { id: 'b', command: './j.sh > b.log 2>&1' },
  ];
  const list = async () => [PS[0], own(700, '/bin/sh ./j.sh'), own(710, '/bin/sh ./j.sh'), own(800, '/bin/zsh -lc npm test')];
  const { kept, gone } = await stopTurn({ pid: CLI }, { keep, exited: Promise.resolve(), kill, list, find: codexShellsOf });
  await gone;
  assert.deepEqual(
    kept.map((k) => [k.id, k.groups.map((g) => g.pgid)]),
    [
      ['a', [700, 710]],
      ['b', [700, 710]],
    ],
  );
  assert.deepEqual(killed, [
    [-CLI, 'SIGKILL'],
    [-800, 'SIGKILL'],
  ]);
});

test('#1606 a Codex shell whose `-c` ps shows is kept with a job whose last words it runs', async () => {
  const { killed, kill } = recorder();
  const keep = [{ id: 's', command: 'sh -c ./j.sh > a.log 2>&1' }]; // the login shell is replaced by `sh -c ./j.sh`
  const list = async () => [PS[0], own(800, 'sh -c ./j.sh')];
  const { kept, gone } = await stopTurn({ pid: CLI }, { keep, exited: Promise.resolve(), kill, list, find: codexShellsOf });
  await gone;
  assert.deepEqual(
    kept.map((k) => [k.id, k.groups.map((g) => g.pgid)]),
    [['s', [800]]],
  );
  assert.deepEqual(killed, [[-CLI, 'SIGKILL']]);
});

/** A turn’s Stop that keeps these jobs, beside these shells. @param {any[]} keep @param {any[]} procs */
async function keepTurn(keep, procs) {
  const { killed, kill } = recorder();
  const { kept, gone } = await stopTurn({ pid: CLI }, { keep, exited: Promise.resolve(), kill, list: async () => [PS[0], ...procs], find: codexShellsOf });
  await gone;
  return { kept: kept.map((k) => [k.id, k.groups.map((g) => g.pgid)]), killed };
}

test('#1606 a turn’s Stop keeps a multi-line Codex job whose shell ps shows with its newline as \\012', async () => {
  // macOS ps prints a newline inside an argument as `\012` (a real `zsh -c $'sleep 7\ntrue'`), so the job matches nothing.
  const job = { id: 'm', command: 'sleep 45\ntrue' };
  const shell = own(745, '/bin/zsh -lc sleep 45\\012true');
  assert.deepEqual(await keepTurn([job], [shell]), { kept: [['m', [745]]], killed: [[-CLI, 'SIGKILL']] });
  assert.deepEqual(await stopOne([shell], job, [job]), { pgid: null, killed: [] }, 'its own Stop still can’t tell, so signals nothing');
});

test('#1606 a turn’s Stop keeps a Codex job recorded in a shell wrapper unwrapShell leaves as it is', async () => {
  // unwrapShell unwraps `-lc` alone, so `-c`’s command is passed as recorded, and its shell, which ps shows, runs none.
  const job = { id: 'z', command: "/bin/zsh -c 'sleep 45'" };
  assert.deepEqual(await keepTurn([job], [own(745, '/bin/zsh -c sleep 45')]), { kept: [['z', [745]]], killed: [[-CLI, 'SIGKILL']] });
});

test('#1606 of two running Codex jobs with the same command, a job’s own Stop signals neither’s shell', async () => {
  const a = { id: 'a', command: './j.sh' };
  const b = { id: 'b', command: './j.sh' };
  const procs = [own(700, '/bin/zsh -lc ./j.sh'), own(710, '/bin/zsh -lc ./j.sh')];
  assert.deepEqual(await stopOne(procs, a, [a, b]), { pgid: null, killed: [] });
  assert.deepEqual(await stopOne(procs, b, [a, b]), { pgid: null, killed: [] });
  assert.deepEqual(await stopOne(procs.slice(1), a, [a, b]), { pgid: null, killed: [] }, 'nor, once one has gone, the other’s');
  const c = { id: 'c', command: './k.sh' };
  assert.deepEqual(await stopOne([...procs, own(720, '/bin/zsh -lc ./k.sh')], c, [a, b, c]), { pgid: 720, killed: [[-720, 'SIGINT']] });
});
