// The record of each stand-in decision, for the UAT session’s studies (designs/architecture/stand-in.md, “Measuring
// it”): one JSON line each in stand-in.jsonl in the data folder. It records what the stand-in saw, its answer, what it
// decided and why, how long the room had waited, and what Postbox did with it, holds included. The file is private:
// it never reaches a page.

import { appendFile } from 'node:fs/promises';
import { cutText } from '../shared/text-parts.mjs';

/** The most of any one field a record keeps: what it saw is its whole prompt, which is bounded already. */
const FIELD_MAX = 64_000;
/** How many records a runtime keeps in memory, newest last, for a test or a run with no data folder. */
const KEPT = 200;

/** Each runtime’s file, and its records in memory. */
const files = new WeakMap();
/** @type {WeakMap<object, any[]>} */
const kept = new WeakMap();

/** Where a runtime’s records go. @param {any} rt @param {string | null} file */
export const recordTo = (rt, file) => files.set(rt, file);

/** The runtime’s records in memory, oldest first. @param {any} rt @returns {any[]} */
export const records = (rt) => kept.get(rt) ?? [];

/** Adds a record, and appends it to the file. A failed write is logged and the room goes on. @param {any} rt @param {Record<string, any>} entry */
export function record(rt, entry) {
  const line = Object.fromEntries(Object.entries(entry).map(([k, v]) => [k, typeof v === 'string' ? cutText(v, FIELD_MAX) : v]));
  const list = kept.get(rt) ?? [];
  list.push(line);
  if (list.length > KEPT) list.shift();
  kept.set(rt, list);
  const file = files.get(rt);
  if (file) appendFile(file, `${JSON.stringify(line)}\n`).catch((e) => console.error(`Postbox couldn’t write the stand-in’s record to ${file}: ${e.message}`));
  return line;
}
