// How a table block shows one cell’s value.

// A column named for a year or an id shows its whole numbers without separators, so 2023 never reads “2,023” (#836,
// #844). A label that ends with the name is one (“Fiscal year”, “Paper IDs”), and so is one that starts with it in the
// singular with no amount after (“Year founded”, but not “ID count”). An amount such as “Revenue per year” or “IDs
// found” keeps its separators.
const SINGULAR = /^(?:year|yr|id)$/i;
const NAME = /^(?:years?|yr|ids?)$/i;
const BEFORE_AMOUNT = /^(?:per|by|of|a|an|each|every|in|for)$/i;
const AMOUNT = /^(?:counts?|totals?|sum|growth|revenue|sales|change|over|end|to|date|\d+)$/i;

/** The words of a label or id, split at anything but letters and digits and at camelCase (“paperId” is “paper Id”).
 * A slash before a name reads as “per”. A note in parentheses at the end counts only when the words before it name
 * nothing: “Years (FY)” is “Years”, while “Revenue (per year)” is “Revenue per year”. @param {string} s */
function wordsOf(s) {
  const text = s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/\s*\/\s*(?=(?:years?|yr|ids?)\b)/gi, ' per ');
  const split = (x) => x.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const note = text.match(/^(.*?)\(([^)]*)\)[^\p{L}\p{N}]*$/u);
  if (!note) return split(text);
  const before = split(note[1]);
  return before.some((w) => NAME.test(w)) ? before : [...before, ...split(note[2])];
}

/** Whether these words name a year or an id. @param {string[]} w */
function names(w) {
  if (w.some((x, i) => i > 0 && NAME.test(x) && BEFORE_AMOUNT.test(w[i - 1]))) return false;
  if (w.length > 0 && NAME.test(w[w.length - 1])) return true;
  return SINGULAR.test(w[0] ?? '') && !w.slice(1).some((x) => AMOUNT.test(x));
}

/**
 * Whether the column names a year or an id: by its label when the label holds one of the words year, years, yr, id or
 * ids, and by the column’s id when it holds none.
 * @param {{ id?: string, label?: string } | undefined} col
 */
function namesYearOrId(col) {
  const label = wordsOf(col?.label ?? '');
  return names(label.some((w) => NAME.test(w)) ? label : wordsOf(col?.id ?? ''));
}

/** @param {unknown} v @param {{ id?: string, label?: string }} [col] */
export function fmtCell(v, col) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number' && Number.isInteger(v) && namesYearOrId(col)) return String(v);
  if (typeof v === 'number') return v.toLocaleString('en-US');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
}
