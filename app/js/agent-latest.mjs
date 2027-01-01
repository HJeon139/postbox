// Going to an agent’s latest message (#2640): its ring in the Agents section goes there while the agent doesn’t need
// the person, and to what it needs while it does (needs-nav.mjs). Each thread’s header keeps each session’s latest
// message there (shared/thread-header.mjs), so this reads the conversation’s headers and none of its items, and the
// jump loads the range around a message the page doesn’t hold.

import { headerOf, S } from './client.mjs';
import { needsMe } from './needs-mine.mjs';
import { goToItem, goToNeeds } from './needs-nav.mjs';

/**
 * A session’s latest message in its conversation or a topic or side thread of it, or null when it has said nothing.
 * @param {import('/shared/stored-types.mjs').Session} se @returns {{ itemId: string, threadId: string } | null}
 */
export function latestOf(se) {
  const conv = se.threadId;
  if (!conv) return null;
  const threads = [conv, ...Object.values(S().threads).flatMap((t) => (t.parentId === conv ? [t.id] : []))];
  /** @type {{ itemId: string, threadId: string, at: number } | null} */
  let best = null;
  for (const threadId of threads) {
    const said = headerOf(threadId).latest?.[se.id];
    const at = said?.at ?? 0;
    if (said && (!best || at > best.at)) best = { itemId: said.id, threadId, at };
  }
  return best && { itemId: best.itemId, threadId: best.threadId };
}

/** What the ring’s button says it does: go to what the agent needs, or to its latest message. @param {any} se */
export const ringGoes = (se) => (needsMe(se) ? `Go to what ${se.handle} needs` : `Go to ${se.handle}’s latest message`);

/** Goes to what the agent needs while it needs the person, else to its latest message; with none, nothing. @param {any} se */
export function goFromRing(se) {
  if (needsMe(se)) return goToNeeds(se);
  const latest = latestOf(se);
  if (latest) void goToItem(latest.itemId, latest.threadId);
}
