import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAmount } from '../vendor/amounts/index.mjs';

const STATEMENTS = join(import.meta.dirname, '..', 'records', 'statements');
export const OFFICES = { berlin: 'EUR', zurich: 'CHF', dublin: 'EUR' };

/** An office’s lines for a month. @param {string} office @param {string} month */
export function linesOf(office, month) {
  const [, ...rows] = readFileSync(join(STATEMENTS, `${office}-${month}.csv`), 'utf8')
    .trim()
    .split('\n');
  return rows.map((row) => {
    const [date, text, amount] = row.split(';');
    return { date, text, amount: parseAmount(amount) };
  });
}
