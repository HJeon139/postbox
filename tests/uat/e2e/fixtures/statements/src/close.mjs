import { toCents } from '@ledger/rounding';
import { linesOf, OFFICES } from './import.mjs';
import { rateFor } from './rates.mjs';

/** A month’s total in euros for each office, and for all of them. @param {string} month */
export function closeOf(month) {
  const offices = Object.entries(OFFICES).map(([office, currency]) => {
    const rate = rateFor(currency, month);
    const total = linesOf(office, month).reduce((sum, l) => sum + l.amount, 0) * rate.eur;
    return { office, total, rateFrom: rate.from };
  });
  return { month, total: toCents(offices.reduce((sum, o) => sum + o.total, 0)), offices: offices.map((o) => ({ ...o, total: toCents(o.total) })) };
}
