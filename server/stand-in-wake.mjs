// Whom the stand-in’s message wakes (#2590; designs/architecture/stand-in.md, “What it may do, and must never do”): the
// agent it’s for, and each agent of the conversation its words @mention, as the person’s message would. Never an agent
// the person stopped, or a retired fork: a stand-in never overrides the person’s Stop. In burndown-2 on 24 December 2026
// its words woke neither the agent it told, still flagged failed for a turn it had worked past since, nor the one it
// named: an agent that has worked since a failure isn’t failed any more (server/worked-past.mjs), so they wake it.

import { stoppedBy } from './entry-starts.mjs';
import { mentionedIn } from './room-mentions.mjs';
import { stoppedByPerson } from './stand-in-waits.mjs';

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
 * Sends the stand-in’s words to the agent it’s for and each agent they name, as an entry that wakes it. One still failed,
 * which hasn’t worked since its failure, takes nothing but the person’s own action, so the words wait for its next turn,
 * and its failure stays the person’s. Returns the named agents it woke, and those its words wait for and why
 * (stoppedBy), so its line never says it woke one it didn’t.
 * @param {any} rt @param {{ threadId: string, se: any }} wait @param {string} text  what the stand-in said
 * @param {(to: string) => void} send  sends the words to one agent, waking it
 * @returns {{ woke: string[], waiting: { handle: string, why: string }[] }}
 */
export function wakeFor(rt, { threadId, se }, text, send) {
  const to = [se, ...namedIn(rt, threadId, se, text)];
  for (const x of to) send(x.id);
  const named = to.slice(1).map((x) => ({ handle: x.handle, why: stoppedBy(rt.store.pending.session(x.id)) }));
  return {
    woke: named.filter((x) => !x.why).map((x) => x.handle),
    waiting: named.flatMap((x) => (x.why ? [{ handle: x.handle, why: x.why }] : [])),
  };
}
