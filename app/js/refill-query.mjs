// What a resync loads of each open conversation (client.mjs, refill).

import { readingAt } from './page-place.mjs';
import { windowOn } from './window-flag.mjs';
import { PAGE } from './window-limits.mjs';

/**
 * The message a resync loads an open conversation around, so what’s read stays; null for its latest. @param {string} id
 * @param {import('./item-ranges.mjs').Range | undefined} r  the range the page holds @param {any[]} list
 */
function refillAround(id, r, list) {
  const reading = readingAt(id);
  const at = reading ? list.findIndex((it) => it.id === reading) : -1;
  const short = r && r.start + list.length < r.total;
  if (at >= 0 && (short || at < list.length - PAGE)) return reading;
  return short ? (list[list.length >> 1]?.id ?? null) : null;
}

/**
 * What a resync loads of an open conversation: all of it with the window off, which mounts every item; around what the
 * person reads; or the latest, if that has it.
 * @param {string} id @param {import('./item-ranges.mjs').Range | undefined} r @param {any[]} list
 */
export function refillQuery(id, r, list) {
  if (!windowOn()) return '?limit=all';
  const around = refillAround(id, r, list);
  // With the first items, for Home, and those around the open asks, for ⌃J, as the opening load has them (open-threads.mjs).
  return around ? `?around=${encodeURIComponent(around)}&head=200&asks=100` : '?head=200&asks=100';
}
