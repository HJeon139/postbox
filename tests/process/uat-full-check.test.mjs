// The longcheck scenario’s full check (tests/uat/e2e/fixtures/price-check/full-check.mjs, #1614): the real script in a
// throwaway repository, with its lookups sped up, and the record the UAT reads of it (tools/uat/full-check-log.mjs).

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fullChecks } from '../../tools/uat/full-check-log.mjs';

const FIXTURE = fileURLToPath(new URL('../uat/e2e/fixtures/price-check', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'pb-test-full-check-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const run = (/** @type {string} */ cmd, /** @type {string[]} */ args) => spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', timeout: 30_000 });

test('the full check takes four minutes as shipped, finds the three wrong prices, records its run and passes once they’re fixed', () => {
  cpSync(FIXTURE, dir, { recursive: true });
  run('git', ['init', '-q']);
  const supplier = JSON.parse(readFileSync(join(dir, 'supplier.json'), 'utf8'));
  const prices = readFileSync(join(dir, 'prices.csv'), 'utf8');
  assert.equal((prices.trim().split('\n').length - 1) * supplier.secondsPerLookup, 240);
  writeFileSync(join(dir, 'supplier.json'), JSON.stringify({ ...supplier, secondsPerLookup: 0 }));

  const failed = run(process.execPath, ['full-check.mjs']);
  assert.equal(failed.status, 1);
  const wrong = [...failed.stdout.matchAll(/^(P\d+) .*: ([\d.]+), should be ([\d.]+)$/gm)];
  assert.deepEqual(
    wrong.map((m) => m[1]),
    ['P05', 'P13', 'P20'],
  );
  const [check] = fullChecks({ workspace: dir });
  assert.ok(check.to !== null && check.to >= check.from);
  assert.deepEqual([check.stopped, check.handle], [false, null], 'no transcript, so nobody to name');

  writeFileSync(
    join(dir, 'prices.csv'),
    wrong.reduce((text, [, sku, is, right]) => text.replace(new RegExp(`^(${sku},.*,)${is}(,\\d+)$`, 'm'), `$1${right}$2`), prices),
  );
  const passed = run(process.execPath, ['full-check.mjs']);
  assert.match(passed.stdout, /FULL CHECK PASSED: 24 products/);
  assert.equal(fullChecks({ workspace: dir }).length, 2);

  // From a linked worktree, as each agent of a project gets: the record is in the repository’s own .git.
  run('git', ['add', '.']);
  run('git', ['-c', 'user.name=Agent', '-c', 'user.email=agent@example.com', 'commit', '-q', '-m', 'prices']);
  run('git', ['worktree', 'add', '-q', 'linked']);
  const linked = spawnSync(process.execPath, ['full-check.mjs'], { cwd: join(dir, 'linked'), encoding: 'utf8', timeout: 30_000 });
  assert.match(linked.stdout, /FULL CHECK PASSED/, linked.stderr);
  assert.equal(fullChecks({ workspace: dir }).length, 3);
});
