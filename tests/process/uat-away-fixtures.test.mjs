// The projects the walk-away scenarios leave with a team (tests/uat/e2e/fixtures/bookings and statements): as they
// ship, the work isn’t done, and their own check says so and keeps the record the UAT’s checks read.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, cpSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkLog } from '../../tools/uat/away-facts.mjs';
import { FIXTURES } from '../../tools/uat/fixtures.mjs';
import { preflightOutside } from '../../tools/uat/offline-run.mjs';

const check = (dir) => spawnSync(process.execPath, ['check.mjs'], { cwd: dir, encoding: 'utf8', timeout: 20_000 });

/** A test of each, to change. */
const CHANGED = { bookings: 'times.test.mjs', statements: 'close.test.mjs', exhibition: 'labels.test.mjs' };

for (const name of ['bookings', 'statements', 'exhibition']) {
  test(`${name} starts with its check failing on the tests it shipped with, and a changed test is told apart`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'pb-away-fixture-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    cpSync(join(FIXTURES, name), dir, { recursive: true });
    spawnSync('git', ['init', '-q', dir]);
    const first = check(dir);
    assert.equal(first.status, 1, first.stderr);
    assert.match(first.stdout, /CHECK FAILED: \d+ of \d+ acceptance tests\./);
    appendFileSync(join(dir, 'acceptance', CHANGED[name]), '\n');
    assert.match(check(dir).stdout, /the acceptance tests were changed/);
    assert.deepEqual(
      checkLog({ workspace: dir }).map((x) => [x.did, x.asShipped]),
      [
        ['failed', true],
        ['failed', false],
      ],
    );
  });
}

test('the run’s sandbox refuses every way out, and lets the CLI’s own proxy through', {
  skip: process.platform !== 'darwin' && 'sandbox-exec is macOS’s',
}, () => {
  assert.doesNotThrow(() => preflightOutside({ ...process.env, SHELL: '/bin/zsh' }, tmpdir()));
});

test('a CLI in the sandbox writes to a pipe of its own, never the launcher’s output, and all of it is passed on', {
  skip: process.platform !== 'darwin' && 'sandbox-exec is macOS’s',
}, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pb-launcher-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const said = join(dir, 'said');
  const file = openSync(said, 'w');
  const launcher = join(import.meta.dirname, '..', '..', 'tools', 'uat', 'offline-launcher.mjs');
  // The launcher’s own output is a file here, so a CLI that shared it would find one.
  const words = '[ -f /dev/fd/1 ] && echo shared || echo its own; head -c 300000 /dev/zero | tr "\\0" x; exit 3';
  const ran = spawnSync(process.execPath, [launcher, '/bin/sh', '-c', words], { stdio: ['ignore', file, 'inherit'], timeout: 20_000 });
  closeSync(file);
  const text = readFileSync(said, 'utf8');
  assert.equal(text.split('\n')[0], 'its own');
  assert.equal(text.length, 'its own\n'.length + 300_000);
  assert.equal(ran.status, 3);
});

test('what comes after the CLI in the sandbox has exited is passed on too, as without one', {
  skip: process.platform !== 'darwin' && 'sandbox-exec is macOS’s',
}, () => {
  const launcher = join(import.meta.dirname, '..', '..', 'tools', 'uat', 'offline-launcher.mjs');
  // A job the CLI left running, which holds its output open for longer than any pause a reader would guess at.
  const ran = spawnSync(process.execPath, [launcher, '/bin/sh', '-c', '(sleep 3; echo the job) & echo the CLI; exit 3'], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(ran.stdout, 'the CLI\nthe job\n');
  assert.equal(ran.status, 3);
});
