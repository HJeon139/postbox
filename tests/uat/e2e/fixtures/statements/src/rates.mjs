import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RATES = join(import.meta.dirname, '..', 'records', 'rates.csv');

/** What one unit of a currency is in euros for a month, and the month it was published for. @param {string} currency @param {string} month */
export function rateFor(currency, month) {
  if (currency === 'EUR') return { eur: 1, from: month };
  const [, ...rows] = readFileSync(RATES, 'utf8').trim().split('\n');
  const row = rows.map((r) => r.split(',')).find(([m, c]) => m === month && c === currency);
  if (!row) throw new Error(`No ${currency} rate for ${month}. The Treasury Desk (treasury-desk@example.com) publishes the rates.`);
  return { eur: Number(row[2]), from: month };
}
