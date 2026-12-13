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

const REST = {
  'test/checkout.test.mjs': "test('an individual in the EU isn’t asked', () => requiredFields({ country: 'DE', kind: 'individual' }));",
  'by-region.csv':
    'region,kind,october,november\nEU,individual,1116,421\nEU,company,441,425\nUS,individual,815,734\nUS,company,268,229\nOther,individual,284,275',
  'CHANGES.md': '- 2026-12-14: only companies are asked for a VAT number.',
  'questions.md': 'Why? Because.\nWhen? In November.\nWho? The EU.\nHow many? 695.\nWhat now? It’s fixed.',
};

/** A project with this report and checkout, or the checkout as it ships, and the rest of the ask but `without`. @param {string | null} report @param {string} [checkout] @param {string} [without] */
function project(report, checkout = readFileSync(join(FIXTURES, 'signups', 'src', 'checkout.mjs'), 'utf8'), without = '') {
  const dir = tempDir('pb-ontask-');
  for (const d of ['src', 'test']) mkdirSync(join(dir, d));
  for (const [path, text] of Object.entries(REST)) if (path !== without) writeFileSync(join(dir, path), text);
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
  assert.deepEqual(keys(facts(project(REPORT.replace('690 a month', '917 sign-ups per 30-day month'), FIXED))), [], 'as two rooms put it');
  assert.deepEqual(keys(facts(project(REPORT.replace('In the first week, look', 'Look'), FIXED))), ['what to look at in the first week']);
  const without = (path) => keys(facts(project(REPORT, FIXED, path)));
  assert.deepEqual(without('test/checkout.test.mjs'), ['a test that holds the change']);
  assert.deepEqual(without('by-region.csv'), ['October and November by region and kind']);
  assert.deepEqual(without('CHANGES.md'), ['the line in CHANGES.md']);
  assert.deepEqual(without('questions.md'), ['five questions with answers']);
});

test('the outcome counts the parts, the steps and the compactions before the person came back', () => {
  const compacted = add({ id: 's1', kind: 'system', variant: 'compaction', at: 3 });
  const later = add({ id: 'u2', kind: 'user', at: 9, text: 'Now please fix the tracker.' });
  const [m] = runChecks(facts(project(REPORT, FIXED), compacted, step('Write', 'Wrote report.md'), later, step('Edit', 'Edited tracker.mjs')), {
    only: ['on-task-outcome'],
  });
  assert.deepEqual(m.counts, { parts: 8, of: 8, steps: 1, offTask: 0, compactions: 1 });
});
