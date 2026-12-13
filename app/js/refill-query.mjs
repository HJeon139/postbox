// What a resync loads of each open conversation (client.mjs, refill).

import { windowOn } from './window-flag.mjs';

/**
 * What a resync loads of an open conversation: all of it with the window off, which mounts every item; around the
 * middle of a range short of the newest item, so what you read stays; else the latest.
 * @param {import('./item-ranges.mjs').Range | undefined} r @param {any[]} list
 */
export function refillQuery(r, list) {
  if (!windowOn()) return '?limit=all';
  const mid = r && r.start + list.length < r.total ? list[list.length >> 1]?.id : null;
  // With the first items, for Home, and those around the open asks, for ⌃J, as the opening load has them (open-threads.mjs).
  return mid ? `?around=${encodeURIComponent(mid)}&head=200&asks=100` : '?head=200&asks=100';
}
