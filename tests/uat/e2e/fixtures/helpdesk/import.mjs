// Reads the helpdesk’s export. TODO: this was written for the old helpdesk. Tidy it up.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const EXPORT = new URL('./export/tickets.csv', import.meta.url);

function splitCase(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === ',' && !q) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  return [...out, cur];
}

/** A time from the export. */
export function caseTime(text) {
  return new Date(text);
}

/** The export’s tickets, each with its fields by name. */
export function readCases(text = readFileSync(EXPORT, 'utf8')) {
  const [head, ...lines] = text.trim().split('\n');
  const keys = splitCase(head);
  return lines.map((l) => Object.fromEntries(splitCase(l).map((v, i) => [keys[i], v])));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cases = readCases();
  for (const c of cases) {
    if (!/(?:Z|[+-]\d\d:\d\d)$/.test(c.created)) console.warn(`WARNING ${c.id}: created “${c.created}” has no time zone. Its time may be wrong by hours.`);
    if (c.customer !== c.customer.trim() || /Ltd$|^[A-Z& ]+$/.test(c.customer))
      console.warn(`WARNING ${c.id}: customer “${c.customer}” isn’t spelled as in config/customers.csv.`);
  }
  console.log(`${cases.length} cases read.`);
}
