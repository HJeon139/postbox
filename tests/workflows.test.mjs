import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const DIR = new URL('../.github/workflows/', import.meta.url);
const ACTIONS = new URL('../.github/actions/', import.meta.url);

/** Lines that call a status function outside an `if:`. GitHub allows them only there; anywhere else the whole
 * workflow is invalid, and no run of it starts (#391 did this to the prompt gate). */
const misplacedStatus = (text) =>
  text
    .split('\n')
    .map((line, i) => ({ line: line.replace(/(^|\s)#.*$/, ''), n: i + 1 }))
    .filter(({ line }) => /\b(?:success|failure|cancelled|always)\(\)/.test(line) && !/^\s*(?:-\s+)?if:/.test(line))
    .map(({ n }) => n);

test('a workflow calls success(), failure(), cancelled() and always() only in an if', () => {
  for (const name of readdirSync(DIR).filter((f) => f.endsWith('.yml'))) {
    assert.deepEqual(misplacedStatus(readFileSync(new URL(name, DIR), 'utf8')), [], name);
  }
});

test('so does each local action the workflows use', () => {
  const actions = readdirSync(ACTIONS, { recursive: true }).filter((f) => /(^|\/)action\.ya?ml$/.test(String(f)));
  assert.ok(actions.length > 0, 'the local actions are found');
  for (const name of actions) assert.deepEqual(misplacedStatus(readFileSync(new URL(String(name), ACTIONS), 'utf8')), [], String(name));
});

test('the status-function check catches one in a step’s env', () => {
  const broken = ['    if: always()', '      - if: cancelled()', '        env:', `          CANCELLED: \${{ cancelled() }}`];
  assert.deepEqual(misplacedStatus(broken.join('\n')), [4]);
});

/** The workflows whose checks the protect-main ruleset requires. GitHub’s merge queue waits for each of them on every
 * merge group, so a workflow that doesn’t run on merge_group holds the queue until its timeout. */
const REQUIRED = ['check.yml', 'dependency-review.yml'];

test('the workflows of the required checks run on merge groups', () => {
  for (const name of REQUIRED) {
    assert.match(readFileSync(new URL(name, DIR), 'utf8'), /^ {2}merge_group:/m, name);
  }
});

test('a workflow that runs on merge groups gives each its own concurrency group', () => {
  // A merge group has no pull request number: a group keyed on it alone is the same for every merge group, and
  // cancel-in-progress would cancel one with the next.
  for (const name of readdirSync(DIR).filter((f) => f.endsWith('.yml'))) {
    const text = readFileSync(new URL(name, DIR), 'utf8');
    if (!/^ {2}merge_group:/m.test(text)) continue;
    const group = text.match(/^ {2}group: (.*)$/m)?.[1] ?? '';
    assert.ok(!group.includes('pull_request.number') || group.includes('||'), `${name}: ${group}`);
  }
});

// #2356: a pull request runs the browser specs late and main runs them plain, so each is green on what’s released.
test('the browser specs run plain on main, both ways on a batch, late elsewhere, and every spec file is in one shard', () => {
  const text = readFileSync(new URL('check.yml', DIR), 'utf8');
  // Which passes run where (#2510): a batch's pull request is the last run before main, so it runs both.
  assert.match(
    text,
    /^ {8}pass: \$\{\{ fromJSON\(github\.event_name == 'push' && '\["plain"\]' \|\| startsWith\(github\.head_ref, 'batch\/'\) && '\["late", "plain"\]' \|\| '\["late"\]'\) \}\}$/m,
  );
  // A batch runs each shard twice in one run, so each pass's job and artifacts are named for it, or the second upload
  // of a name would clash with the first.
  assert.match(text, /^ {4}name: Browser specs \(\$\{\{ matrix\.pass \}\}, /m);
  assert.match(text, /^ {10}name: check-logs-\$\{\{ matrix\.pass \}\}-\$\{\{ matrix\.shard \}\}$/m);
  assert.match(text, /^ {10}name: playwright-traces-\$\{\{ matrix\.pass \}\}-\$\{\{ matrix\.shard \}\}$/m);
  // GitHub reads '' as false, so the form `plain && '' || '300'` would be late on the plain pass too.
  assert.match(text, /^ {10}POSTBOX_STREAM_LAG: \$\{\{ matrix\.pass == 'late' && '300' \|\| '' \}\}$/m);
  const shards = (text.match(/^ {8}shard: \[(.*), demo, budget\]$/m)?.[1] ?? '').split(', ').map(Number);
  const [, every, of] = text.match(/awk -v n="\$SHARD" 'NR % (\d+) == n % (\d+)'/) ?? [];
  assert.equal(every, of);
  assert.deepEqual(
    shards,
    Array.from({ length: Number(every) }, (_, i) => i + 1),
    'a shard for each turn',
  );
  // The shards list the folder itself, so a spec in a folder under it would run nowhere.
  const specs = readdirSync(new URL('browser/', import.meta.url), { recursive: true }).filter((f) => /\.spec\.mjs$/.test(String(f)));
  assert.deepEqual(
    specs.filter((f) => /[\\/]/.test(String(f))),
    [],
  );
  assert.deepEqual(
    specs.filter((f) => String(f).startsWith('demo-a11y')),
    ['demo-a11y.spec.mjs'],
    'the demo shard’s one file',
  );
  // The performance budget runs in its own shard, and in no other (#1166).
  assert.match(text, /specs=tests\/browser\/perf-budget\.spec\.mjs\n/);
  assert.match(text, /grep -v -e \/demo-a11y -e \/perf-budget /);
  assert.ok(specs.includes('perf-budget.spec.mjs'), 'the budget shard’s one file');
});
