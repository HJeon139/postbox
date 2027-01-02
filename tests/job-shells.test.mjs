// Which process group under a CLI is a background job’s (server/adapters/job-shells.mjs), for Codex, from a recorded ps.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { codexCommandsOf, codexShellsOf } from '../server/adapters/job-shells.mjs';
import { parsePs, shellGroups, stopJobUnder, stopTurn } from '../server/adapters/process-group.mjs';

const PS = parsePs(readFileSync(new URL('fixtures/codex-app-server/background-ps.txt', import.meta.url), 'utf8'), true);
const CLI = 515_100;
const JOB = { id: 'exec-1', command: './j.sh > job.log 2>&1' };
const GUIDED = { id: 'exec-1', command: 'mkdir -p .postbox-output; ./j.sh > .postbox-output/check.txt 2>&1' };
const own = (/** @type {number} */ pid, /** @type {string} */ command) => ({ pid, ppid: CLI, pgid: pid, command, leads: true });

test('#1614 Codex’s command is found by what ps shows of it, never its helper or an MCP server', () => {
  const shells = shellGroups(PS, CLI);
  assert.deepEqual(
    shells.map((s) => s.pgid),
    [690, 691, 700],
  );
  const { found, others } = codexShellsOf(shells, [JOB]);
  assert.equal(found[0].shell?.pgid, 700);
  assert.deepEqual(others, []);
  const two = [...shells, own(710, 'node other.mjs')]; // so not found as the only one left
  assert.equal(codexShellsOf(two, [GUIDED]).found[0].shell?.pgid, 700, 'started as the guide says');
});

test('#1614 of two Codex commands, each is found by its words, and one whose words ps doesn’t show is the one left', () => {
  const shells = [own(700, 'npm test'), own(710, 'node -e setTimeout(x, 9)')];
  const { found } = codexShellsOf(shells, [
    { id: 'b', command: 'node -e "setTimeout(x, 9)" > b.log 2>&1' },
    { id: 'a', command: 'npm test > a.log 2>&1' },
  ]);
  assert.deepEqual(
    found.map((f) => [f.id, f.shell?.pgid]),
    [
      ['b', 710],
      ['a', 700],
    ],
  );
  assert.equal(codexShellsOf(shells, [{ id: 'c', command: 'make' }]).found[0].shell, null, 'and with two left, neither is guessed');
});

test('#1614 Stop that keeps a Codex job keeps its group alone, and the helper and MCP server are killed', async () => {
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
  const o = { kill, list: async () => PS, find: codexShellsOf };
  const { kept, gone } = await stopTurn({ pid: CLI }, { ...o, keep: [JOB], exited: Promise.resolve() });
  await gone;
  assert.deepEqual(kept, [{ id: 'exec-1', pgid: 700, groups: [{ pgid: 700, command: '/bin/sh ./j.sh' }] }]);
  assert.deepEqual(killed, [
    [-CLI, 'SIGKILL'],
    [-690, 'SIGKILL'],
    [-691, 'SIGKILL'],
  ]);
});

test('#1614 a Codex job’s own Stop reaches its group', async () => {
  const killed = /** @type {any[]} */ ([]);
  const kill = /** @type {any} */ ((/** @type {number} */ pid, /** @type {any} */ sig) => killed.push([pid, sig]));
  assert.equal(await stopJobUnder({ pid: CLI }, JOB, { kill, list: async () => PS, find: codexShellsOf }), 700);
  assert.deepEqual(killed, [[-700, 'SIGINT']]);
});

test('#1606 a Stop of one Codex job whose command no shell runs finds none, not the one command left', async () => {
  const shells = [own(700, '/bin/sh ./j.sh')];
  const gone = { id: 'exec-9', command: './gone.sh > out.log 2>&1' };
  assert.equal(codexCommandsOf(shells, [gone]).found[0].shell, null);
  assert.equal(codexShellsOf(shells, [gone]).found[0].shell?.pgid, 700, 'keeping every job a turn leaves still takes the last group');
  const killed = /** @type {any[]} */ ([]);
  const kill = /** @type {any} */ ((/** @type {number} */ pid, /** @type {any} */ sig) => killed.push([pid, sig]));
  assert.equal(await stopJobUnder({ pid: CLI }, gone, { kill, list: async () => PS, find: codexCommandsOf }), null);
  assert.deepEqual(killed, []);
});
