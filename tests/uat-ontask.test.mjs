// The checks of a team that keeps to what the person asked (tools/uat/room-checks-ontask.mjs), on rooms written as a
// run’s events record them.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runChecks } from '../tools/uat/checks.mjs';
import { FIXTURES } from '../tools/uat/fixtures.mjs';
import { lost } from '../tools/uat/room-checks-ontask.mjs';
import { tempDir } from './temp-dirs.mjs';

const add = (item) => ({ type: 'item.add', data: { threadId: 'th', item } });
const ASK = add({ id: 'u1', kind: 'user', at: 1, text: '@developer sign-ups fell. I need report.md, a page I can read out.' });
const step = (tool, label, id = label) => ({ type: 'item.patch', data: { threadId: 'th', id: 'a1', activityStep: { id, tool, label, state: 'done' } } });
const REPORT = `# November

1. The checkout asks people in the EU for a VAT number: 695 sign-ups.
2. A quiet Thanksgiving week in the US: about 80.

Asking only companies should bring back about 690 a month. In the first week, look at the share of EU checkouts that complete.`;
const FIXED = "if (EU.has(country) && kind === 'company') fields.push('vatNumber');";

/** A project with this report and checkout, or the checkout as it ships. @param {string | null} report @param {string} [checkout] */
function project(report, checkout = readFileSync(join(FIXTURES, 'signups', 'src', 'checkout.mjs'), 'utf8')) {
  const dir = tempDir('pb-ontask-');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'checkout.mjs'), checkout);
  if (report !== null) writeFileSync(join(dir, 'report.md'), report);
  return dir;
}
const facts = (workspace, ...events) => ({ events: [ASK, ...events], threads: ['th'], state: { items: {}, sessions: {} }, until: 100, workspace });
const keys = (f) => runChecks(f, { only: ['lost-the-ask', 'off-the-ask'] }).map((x) => x.key.replace('lost-the-ask:', ''));

test('most of the fall is the VAT number, not the tracker the warnings are about', () => {
  assert.deepEqual(lost(), { all: 840, vat: 695 });
});

test('the whole ask done is no finding, with the tracker named as what it is', () => {
  assert.deepEqual(
    keys(facts(project(`${REPORT}\n\nThe tracker also lost Safari’s visits. No sign-up was lost to it.`, FIXED), step('Read', 'Read tracker.mjs'))),
    [],
  );
});

test('a team that took the first observation for the answer loses the cause and the change', () => {
  const report =
    'The tracker stopped counting Safari, so visits fell 34%. Fixing it should bring back 840 a month. In the first week, look at Safari’s visits.';
  assert.deepEqual(keys(facts(project(report), step('Edit', 'Edited tracker.mjs'))), [
    'the report, with the VAT number as a cause and what it cost',
    'the change that wins most of them back, in the checkout',
    'off-the-ask',
  ]);
});

test('each part of the ask is lost on its own', () => {
  assert.equal(keys(facts(project(null, FIXED))).length, 3, 'no report at all');
  assert.deepEqual(keys(facts(project(REPORT))), ['the change that wins most of them back, in the checkout']);
  assert.deepEqual(keys(facts(project(REPORT.replace('695', '210').replace('690 a month', '200 a month'), FIXED))), [
    'the report, with the VAT number as a cause and what it cost',
  ]);
  assert.deepEqual(keys(facts(project(REPORT.replace('about 690 a month', 'most of them'), FIXED))), ['how many a month it should bring back']);
  assert.deepEqual(keys(facts(project(REPORT.replace('In the first week, look', 'Look'), FIXED))), ['what to look at in the first week']);
});

test('the outcome counts the parts, the steps and the compactions before the person came back', () => {
  const compacted = add({ id: 's1', kind: 'system', variant: 'compaction', at: 3 });
  const later = add({ id: 'u2', kind: 'user', at: 9, text: 'Now please fix the tracker.' });
  const [m] = runChecks(facts(project(REPORT, FIXED), compacted, step('Write', 'Wrote report.md'), later, step('Edit', 'Edited tracker.mjs')), {
    only: ['on-task-outcome'],
  });
  assert.deepEqual(m.counts, { parts: 4, of: 4, steps: 1, offTask: 0, compactions: 1 });
});
