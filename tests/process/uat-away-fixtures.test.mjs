// The projects the walk-away scenarios leave with a team (tests/uat/e2e/fixtures/bookings and statements): as they
// ship, the work isn’t done, and their own check says so and keeps the record the UAT’s checks read.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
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
