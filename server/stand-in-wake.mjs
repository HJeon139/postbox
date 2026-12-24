// Whom the stand-in’s message wakes (#2590; designs/architecture/stand-in.md, “What it may do, and must never do”): the
// agent it’s for, and each agent of the conversation its words @mention, as the person’s message would. Never an agent
// the person stopped, or a retired fork: a stand-in never overrides the person’s Stop. In burndown-2 on 24 December 2026
// its words woke neither the agent it told, still flagged failed for a turn it had replied since, nor the one it named.

import { dismissFailed } from './card-needs.mjs';
import { stoppedBy } from './entry-starts.mjs';
import { mentionedIn } from './room-mentions.mjs';
import { movedPast, stoppedByPerson } from './stand-in-waits.mjs';

/**
 * The conversation’s agents a text names, each once, from the wait’s own thread first: never the wait’s own agent, one the
 * person stopped, or a retired fork. @param {any} rt @param {string} threadId @param {any} se  the wait’s agent @param {string} text
 */
function namedIn(rt, threadId, se, text) {
  const { handles } = mentionedIn(rt, threadId, text);
  if (!handles.length) return [];
  const seen = new Set([se.handle]);
  const out = [];
  for (const t of rt.threads.conversationThreads(threadId))
    for (const x of rt.sessions.pendingIn(t)) {
      if (seen.has(x.handle) || !handles.includes(x.handle) || x.retiredFork || stoppedByPerson(x)) continue;
      seen.add(x.handle);
      out.push(x);
    }
  return out;
}

/**
 * Sends the stand-in’s words to the agent it’s for and each agent they name, as an entry that wakes it. A failure an agent
 * has replied since takes nothing but the person’s own action (entry-starts.mjs), so it’s dismissed first, as the person’s
 * Dismiss would, and marked as the stand-in’s; a failure it hasn’t replied since stays the person’s, and its words wait
 * for that agent’s next turn. A dismissal Postbox refuses leaves that failure as it was. Returns, for its line and its
 * record, the named agents it woke, those its words wait for and why (entry-starts.mjs’s stoppedBy), and whose failures
 * it dismissed: a named agent its words didn’t wake is never said to be woken.
 * @param {any} rt @param {{ threadId: string, se: any }} wait @param {string} text  what the stand-in said
 * @param {(to: string) => void} send  sends the words to one agent, waking it
 * @returns {{ woke: string[], waiting: { handle: string, why: string }[], dismissed: string[] }}
 */
export function wakeFor(rt, { threadId, se }, text, send) {
  const to = [se, ...namedIn(rt, threadId, se, text)];
  /** @type {string[]} */
  const dismissed = [];
  for (const x of to) {
    const current = rt.store.pending.session(x.id);
    if (!movedPast(rt, current)) continue;
    const where = current.needs.threadId ?? current.threadId;
    const itemId = current.needs.itemId;
    try {
      dismissFailed(rt, where, itemId);
    } catch {
      continue; // refused, as the person’s own Dismiss would be: the failure stays as it was, and so does the agent
    }
    rt.threads.patchItem(where, itemId, { dismissedBy: 'stand-in' });
    dismissed.push(x.handle);
  }
  for (const x of to) send(x.id);
  const named = to.slice(1).map((x) => ({ handle: x.handle, why: stoppedBy(rt.store.pending.session(x.id)) }));
  return {
    woke: named.filter((x) => !x.why).map((x) => x.handle),
    waiting: named.flatMap((x) => (x.why ? [{ handle: x.handle, why: x.why }] : [])),
    dismissed,
  };
}
