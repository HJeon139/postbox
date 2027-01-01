// Selecting several rows of a list you pick in (manage-list.mjs; #2687): while a list selects, each row has a box, a
// click or Space checks it, and Shift takes the run from the last one checked, as lists do. The arrow keys still move
// the pick, which is where the keyboard is, and check nothing.

import { h, icon } from './dom.mjs';

/**
 * What a list has checked while it selects: the rows’ keys, and the last one checked, for Shift.
 * @typedef {{ keys: Set<string>, last: string | null }} Many
 */

/**
 * Checks a row, or unchecks it; with Shift, the run from the last one checked to it. A row that can’t be selected
 * (`fixed`) is left out, alone or in a run.
 * @param {Many} many @param {{ key: string, fixed?: boolean }[]} rows @param {{ key: string, fixed?: boolean }} row @param {boolean} shift
 */
export function check(many, rows, row, shift) {
  if (row.fixed) return;
  const on = !many.keys.has(row.key);
  const from = shift ? rows.findIndex((r) => r.key === many.last) : -1;
  const to = rows.indexOf(row);
  const run = from < 0 ? [row] : rows.slice(Math.min(from, to), Math.max(from, to) + 1);
  for (const r of run) {
    if (r.fixed) continue;
    if (on) many.keys.add(r.key);
    else many.keys.delete(r.key);
  }
  many.last = row.key;
}

/**
 * A row’s box while its list selects: drawn, not a control, since the row is the option a screen reader hears as
 * selected or not. A row that can’t be selected keeps the box’s room, empty, so the names stay in one column.
 * @param {{ fixed?: boolean }} row
 */
export const checkBox = (row) => h(`span.pick-box${row.fixed ? '.none' : ''}`, { 'aria-hidden': 'true' }, row.fixed ? null : icon('check', 'i-sm'));
