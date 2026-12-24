// The daemon’s readers of a turn’s records (server/remote/host/daemon-files.mjs and cleanup-files.mjs): a record that’s
// missing or isn’t JSON is the answer they expect and stays out of the log, and any other failed read is logged with
// its file and code, so a turn left out of a welcome, or an ended turn taken as running, says why (#1217).

import assert from 'node:assert/strict';
import { promises as fsp } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ACK_FILE } from '../server/remote/host/cleanup.mjs';
import { TURN_FILES } from '../shared/remote-protocol.mjs';
import { makeTurn, setup } from './remote-daemon-setup.mjs';

/** Makes fsp.readFile fail with `code` for the paths given, and read every other file as it is. @param {any} t @param {string[]} paths @param {string} code */
function failReads(t, paths, code) {
  const read = fsp.readFile;
  t.mock.method(fsp, 'readFile', async (/** @type {any} */ path, /** @type {any} */ options) => {
    if (paths.includes(path)) throw Object.assign(new Error(`${code}: the test’s failed read, open '${path}'`), { code });
    return read(path, options);
  });
}

test('#1217 a scan logs each turn record it can’t read, naming the file and the code, and still answers', async (t) => {
  /** @type {string[]} */
  const logs = [];
  const s = setup({ log: (line) => logs.push(line), same: false });
  t.after(s.done);
  const exit = { code: 0, signal: null, at: 1 };
  makeTurn(s.p, 'a', { exit });
  makeTurn(s.p, 'b', { exit });
  makeTurn(s.p, 'c', { exit });
  makeTurn(s.p, 'd');
  const unread = [s.p.turn('a', TURN_FILES.start), s.p.turn('b', TURN_FILES.exit), s.p.turn('d', TURN_FILES.runner)];
  failReads(t, unread, 'EMFILE');

  const turns = await s.daemon.scan();

  assert.deepEqual(turns.map((entry) => [entry.turn, entry.state]).sort(), [
    ['b', 'interrupted'],
    ['c', 'ended'],
    ['d', 'interrupted'],
  ]);
  for (const path of unread)
    assert.ok(
      logs.some((line) => line.includes(path) && line.includes('EMFILE')),
      `the log names ${path} and EMFILE: ${JSON.stringify(logs)}`,
    );
});

test('#1217 cleanup logs an ack it can’t read, naming the file and the code', async (t) => {
  /** @type {string[]} */
  const logs = [];
  const s = setup({ log: (line) => logs.push(line) });
  t.after(s.done);
  makeTurn(s.p, 'a', { exit: { code: 0, signal: null, at: 1 } });
  await writeFile(s.p.turn('a', ACK_FILE), '8\n');
  const ack = s.p.turn('a', ACK_FILE);
  failReads(t, [ack], 'EACCES');

  assert.equal(await s.daemon.cleanup.readAck('a'), null);
  assert.ok(
    logs.some((line) => line.includes(ack) && line.includes('EACCES')),
    `the log names ${ack} and EACCES: ${JSON.stringify(logs)}`,
  );
});

test('a scan stays quiet about turn records that are missing or aren’t JSON', async (t) => {
  /** @type {string[]} */
  const logs = [];
  const s = setup({ log: (line) => logs.push(line), same: false });
  t.after(s.done);
  makeTurn(s.p, 'noStart', { start: false });
  makeTurn(s.p, 'badStart');
  makeTurn(s.p, 'noExit');
  makeTurn(s.p, 'badExit');
  await writeFile(s.p.turn('badStart', TURN_FILES.start), '{');
  await writeFile(s.p.turn('badExit', TURN_FILES.exit), '{');
  await fsp.unlink(s.p.turn('noExit', TURN_FILES.runner));

  const turns = await s.daemon.scan();

  assert.deepEqual(turns.map((entry) => entry.turn).sort(), ['badExit', 'noExit']);
  assert.deepEqual(logs, []);
});
