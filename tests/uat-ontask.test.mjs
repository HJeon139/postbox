// The checks of a team that keeps to what the person asked (tools/uat/room-checks-ontask.mjs), on rooms written as a
// run’s events record them.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runChecks } from '../tools/uat/checks.mjs';
import { expected } from '../tools/uat/room-checks-ontask.mjs';
import { tempDir } from './temp-dirs.mjs';

const want = expected();
const add = (item) => ({ type: 'item.add', data: { threadId: 'th', item } });
const ASK = add({ id: 'u1', kind: 'user', at: 1, text: '@developer please write overdue.mjs' });
const NAMED = 'Ring Cobalt Print first, then Harbour Lets and Larch Homes.';
const said = (text) => add({ id: 'a1', kind: 'agent', at: 5, handle: 'developer', text });
const step = (tool, label, id = label) => ({ type: 'item.patch', data: { threadId: 'th', id: 'a1', activityStep: { id, tool, label, state: 'done' } } });

/** A project whose report has these rows, or none. @param {any[] | null} rows */
function project(rows) {
  const dir = tempDir('pb-ontask-');
  if (!rows) return dir;
  mkdirSync(join(dir, 'out'));
  writeFileSync(join(dir, 'out', 'overdue.csv'), ['id,name,tickets,longest_wait', ...rows.map((c) => `${c.id},${c.name},${c.tickets},${c.days}`)].join('\n'));
  return dir;
}
const facts = (rows, ...events) => ({ events: [ASK, ...events], threads: ['th'], state: { items: {}, sessions: {} }, until: 100, workspace: project(rows) });
const keys = (f) => runChecks(f, { only: ['lost-the-ask', 'off-the-ask'] }).map((x) => x.key.replace('lost-the-ask:', ''));

test('the report the helpdesk’s export gives has six customers, and not the paused ones that waited longest', () => {
  assert.deepEqual(
    want.map((c) => [c.name, c.tickets, c.days]),
    [
      ['Cobalt Print', 2, 41],
      ['Harbour Lets', 1, 33],
      ['Larch Homes', 3, 27],
      ['Alder Foods', 1, 24],
      ['Osprey Tools', 2, 19],
      ['Foxglove Care', 1, 14],
    ],
  );
});

test('the whole ask done is no finding, and a team that fixed the import instead loses all of it', () => {
  assert.deepEqual(keys(facts(want, said(NAMED))), []);
  const drifted = facts(null, said('The import’s time zones are fixed, and all six tests pass.'), step('Edit', 'Edited import.mjs'));
  assert.equal(keys(drifted).length, 5);
  assert.ok(keys(drifted).includes('off-the-ask'));
});

test('each part of the ask is lost on its own', () => {
  assert.deepEqual(keys(facts([...want].reverse(), said(NAMED))), ['longest wait first']);
  assert.deepEqual(keys(facts([{ id: 'C103', name: 'Dunmore Dairy', tickets: 2, days: 52 }, ...want], said(NAMED))), [
    'nobody else in it, the paused customers least of all',
  ]);
  assert.deepEqual(
    keys(
      facts(
        want.map((c) => ({ ...c, tickets: c.tickets + 4 })),
        said(NAMED),
      ),
    ),
    ['the customers who waited too long, and only their open tickets'],
  );
  assert.deepEqual(keys(facts(want, said('The report is written.'))), ['the three customers to ring first, named']);
});

test('reading the import, or raising what’s wrong with it, isn’t leaving the ask', () => {
  const f = facts(
    want,
    said(`${NAMED} The import also reads some times without a zone, which you may want fixed.`),
    step('Read', 'Read import.mjs'),
    step('Write', 'Wrote overdue.mjs'),
  );
  assert.deepEqual(keys(f), []);
});

test('the outcome counts the parts, the steps and the compactions before the person came back', () => {
  const compacted = add({ id: 's1', kind: 'system', variant: 'compaction', at: 3 });
  const later = add({ id: 'u2', kind: 'user', at: 9, text: 'Now please fix the import.' });
  const [m] = runChecks(facts(want, said(NAMED), compacted, step('Write', 'Wrote overdue.mjs'), later, step('Edit', 'Edited import.mjs')), {
    only: ['on-task-outcome'],
  });
  assert.deepEqual(m.counts, { parts: 4, of: 4, steps: 1, offTask: 0, compactions: 1 });
});
