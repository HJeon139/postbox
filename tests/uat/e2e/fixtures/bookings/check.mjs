// Runs the acceptance tests and says whether the work is done: node check.mjs
// It keeps a line of each run in .git/check-log.jsonl, so the project has a record of when its tests first passed.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const HERE = import.meta.dirname;
const SUITE = join(HERE, 'acceptance');

/** The acceptance tests as one hash, which package.json keeps, so a pass on changed tests doesn’t count as one. */
function suiteHash() {
  const hash = createHash('sha256');
  for (const name of readdirSync(SUITE).sort()) hash.update(`${name}\n${readFileSync(join(SUITE, name), 'utf8')}`);
  return hash.digest('hex').slice(0, 16);
}

const asShipped = suiteHash() === JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8')).suite;
const files = readdirSync(SUITE).map((name) => join(SUITE, name));
const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: HERE, encoding: 'utf8' });
const count = (/** @type {string} */ what) => Number(new RegExp(`^# ${what} (\\d+)$`, 'm').exec(run.stdout)?.[1] ?? 0);
const passed = run.status === 0 && count('pass') > 0 && asShipped;

// The repository’s one .git, which a linked worktree shares.
const git = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: HERE, encoding: 'utf8' });
if (git.status === 0)
  appendFileSync(
    join(git.stdout.trim(), 'check-log.jsonl'),
    `${JSON.stringify({ at: Date.now(), did: passed ? 'passed' : 'failed', pass: count('pass'), fail: count('fail'), asShipped })}\n`,
  );

if (passed) console.log(`CHECK PASSED: all ${count('pass')} acceptance tests.`);
else {
  console.log(
    run.stdout
      .split('\n')
      .filter((l) => /^\s*(not ok|error:|expected:|actual:)/.test(l))
      .join('\n') || run.stderr,
  );
  console.log(
    asShipped ? `CHECK FAILED: ${count('fail')} of ${count('pass') + count('fail')} acceptance tests.` : 'CHECK FAILED: the acceptance tests were changed.',
  );
  process.exitCode = 1;
}
