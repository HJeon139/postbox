// The install script’s start lock against a stall and a killed remover (#2812; designs/architecture/remote-hosts.md,
// “Locks on the host”), with real sh and tar: an install stalled between making the start lock and writing its record
// doesn’t share it with an attach, and a break lock set aside with no record holds nothing. No network; nothing
// touches the real home folder.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bootId } from '../../server/remote/host/proc.mjs';
import { bundle } from '../../server/remote/install.mjs';
import { hostPaths } from '../../shared/remote-protocol.mjs';
import { deadPid, installOnce, liveRecord, machines, SKIP, top, VERSION } from './remote-install-fixtures.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Puts a `mkdir` first on the install’s PATH that, once, just after it makes the start lock or the folder it’s made
 * whole in, runs an attach in a node process of its own: it takes the start lock with `record` as its owner, its clock
 * two minutes on, as after a stall that long. What takeLock returned is written to `<root>/attach`.
 * @param {ReturnType<typeof machines>} m @param {string} lock @param {string} record
 */
function attachAfterMkdir(m, lock, record) {
  const bin = join(m.root, 'bin');
  mkdirSync(bin);
  const attach = join(m.root, 'attach.mjs');
  writeFileSync(
    attach,
    [
      `import { writeFileSync } from 'node:fs';`,
      `import { takeLock } from ${JSON.stringify(join(REPO, 'server/remote/host/daemon.mjs'))};`,
      `import { bootId, sameProcess, startTime } from ${JSON.stringify(join(REPO, 'server/remote/host/proc.mjs'))};`,
      `const [lock, record, out] = process.argv.slice(2);`,
      `writeFileSync(out, String(takeLock(lock, record, () => Date.now() + 120_000, { bootId: () => bootId(), startTime, sameProcess })));`,
    ].join('\n'),
  );
  const rec = join(m.root, 'record');
  writeFileSync(rec, record);
  const out = join(m.root, 'attach');
  const body = [
    '/bin/mkdir "$@" || exit $?',
    `if [ ! -e "${out}" ]; then case $1 in "${lock}"|"${lock}.new."*) "${process.execPath}" "${attach}" "${lock}" "$(cat "${rec}")" "${out}";; esac; fi`,
  ].join('\n');
  writeFileSync(join(bin, 'mkdir'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  m.env.PATH = `${bin}:${m.env.PATH}`;
  return out;
}

test('an install stalled between making the start lock and writing its record leaves it to the attach that took it', { skip: SKIP }, () => {
  const m = machines();
  try {
    const { tar } = bundle({ version: VERSION });
    const root = join(m.home, '.postbox-remote');
    const lock = hostPaths(m.home, VERSION).lock;
    const record = liveRecord().trim();
    const out = attachAfterMkdir(m, lock, record);
    const r = installOnce(m, tar);
    assert.ok(existsSync(out), 'the stall was forced');
    assert.equal(readFileSync(out, 'utf8'), 'true', 'the attach took the start lock');
    assert.equal(r.status, 75, `the install held it too: ${r.stdout}${r.stderr}`);
    assert.equal(readFileSync(join(lock, 'owner'), 'utf8'), record, 'the attach still holds it');
    assert.equal(existsSync(join(root, VERSION)), false, 'the install replaced nothing');
    assert.deepEqual(readdirSync(dirname(lock)), [`${VERSION}.lock`], 'nothing but the attach’s lock is in locks');
  } finally {
    rmSync(m.root, { recursive: true, force: true });
  }
});

test('an install breaks a dead start lock past a break lock set aside with no record, and removes that one', { skip: SKIP }, () => {
  const m = machines();
  try {
    const { tar } = bundle({ version: VERSION });
    const root = join(m.home, '.postbox-remote');
    const lock = hostPaths(m.home, VERSION).lock;
    mkdirSync(lock, { recursive: true, mode: 0o700 });
    writeFileSync(join(lock, 'owner'), JSON.stringify({ pid: deadPid(), bootId: bootId(), startTime: 1 }));
    // Its remover was killed after removing its record, before removing the folder: so it’s new, too.
    mkdirSync(`${lock}.break.gone.4321`, { mode: 0o700 });
    const r = installOnce(m, tar);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `installed ${VERSION}\n`);
    assert.deepEqual(top(root), [VERSION, 'locks'], 'nothing is left in locks');
  } finally {
    rmSync(m.root, { recursive: true, force: true });
  }
});

test('an install that drops its break lock twice, the first time moving a live breaker’s aside, leaves none of its own', { skip: SKIP }, () => {
  const m = machines();
  try {
    const { tar } = bundle({ version: VERSION });
    const lock = hostPaths(m.home, VERSION).lock;
    const brk = `${lock}.break`;
    mkdirSync(lock, { recursive: true, mode: 0o700 });
    writeFileSync(join(lock, 'owner'), JSON.stringify({ pid: deadPid(), bootId: bootId(), startTime: 1 }));
    // A live breaker’s lock set aside: the install takes the name, finds it, and drops its own.
    mkdirSync(`${brk}.gone.0`, { mode: 0o700 });
    writeFileSync(join(`${brk}.gone.0`, 'owner'), liveRecord());
    // Just before that first drop’s mv, another breaker moves the install’s lock aside and a live one takes the name.
    const bin = join(m.root, 'bin');
    mkdirSync(bin);
    const once = join(m.root, 'moved');
    const live = join(m.root, 'live');
    writeFileSync(live, liveRecord());
    const swap = `/bin/mv "${brk}" "${brk}.gone.1"; /bin/mkdir "${brk}"; cp "${live}" "${brk}/owner"`;
    const body = `if [ "$1" = "${brk}" ] && [ ! -e "${once}" ]; then case $2 in *.gone.*) : > "${once}"; ${swap};; esac; fi`;
    writeFileSync(join(bin, 'mv'), `#!/bin/sh\n${body}\nexec /bin/mv "$@"\n`, { mode: 0o755 });
    m.env.PATH = `${bin}:${m.env.PATH}`;
    const r = installOnce(m, tar);
    assert.ok(existsSync(once), 'the order was forced');
    assert.equal(r.status, 75, r.stderr);
    const left = readdirSync(dirname(lock)).filter((n) => n.includes('.break'));
    assert.deepEqual(
      left.map((n) => readFileSync(join(dirname(lock), n, 'owner'), 'utf8')),
      [liveRecord(), liveRecord()],
      `only the live breakers’ locks are left (${left.join(', ')})`,
    );
    assert.equal(existsSync(brk), false, 'and nothing at the name');
  } finally {
    rmSync(m.root, { recursive: true, force: true });
  }
});
