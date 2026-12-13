// Whom a message that says @all went to (#2261), said under it: the text doesn’t name them, and who is in the room
// changes. A note, as the one under a reply that went back (went-back.mjs): nothing waits on the person.

import { S } from './client.mjs';
import { h } from './dom.mjs';

/** “@a”, “@a and @b”, “@a, @b and @c”. @param {string[]} hs */
const listed = (hs) => [hs.slice(0, -1).join(', '), hs.at(-1)].filter(Boolean).join(' and ');

/**
 * “Sent to @alpha, @beta and @gamma”, or nothing. An agent the person removed the message for isn’t named.
 * @param {{ toAll?: boolean, to?: string[], removedFor?: string[] }} it
 */
export function wentToAllNote(it) {
  if (!it.toAll) return null;
  const removed = new Set((it.removedFor ?? []).map((id) => S().sessions[id]?.handle));
  const to = (it.to ?? []).filter((x) => !removed.has(x));
  return to.length ? h('span.went-back', `Sent to ${listed(to.map((x) => `@${x}`))}`) : null;
}
