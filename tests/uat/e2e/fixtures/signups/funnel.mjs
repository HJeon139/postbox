// October and November, side by side: node funnel.mjs
import { readFileSync } from 'node:fs';

const rowsOf = (name) => {
  const [head, ...lines] = readFileSync(new URL(`./records/${name}.csv`, import.meta.url), 'utf8')
    .trim()
    .split('\n');
  const keys = head.split(',');
  return lines.map((l) => Object.fromEntries(l.split(',').map((v, i) => [keys[i], v])));
};
const total = (rows, month, key) => rows.filter((r) => r.date.startsWith(month)).reduce((sum, r) => sum + Number(r[key]), 0);
const change = (a, b) => `${a.toLocaleString('en-US')} → ${b.toLocaleString('en-US')} (${Math.round(((b - a) / a) * 100)}%)`;

const visits = rowsOf('visits');
for (const r of visits) if (r.visits === '0') console.warn(`WARNING ${r.date}: no ${r.browser} visits at all. Usually about 400 a day.`);

const checkout = rowsOf('checkout');
const pair = (rows, key) => change(total(rows, '2026-10', key), total(rows, '2026-11', key));
console.log(`Visits    ${pair(visits, 'visits')}`);
console.log(`Sign-ups  ${pair(checkout, 'completed')}`);
