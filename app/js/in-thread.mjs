// Who is in a topic thread now (#228, #2584): the conversation’s own agents that started it or answered there, while
// they’re still in the conversation, and the temporary agents at work there (#1614). Each answers from its one session
// in the conversation, so the thread keeps no list of its agents: its speakers are everyone who ever posted, and one
// that left, or a temporary agent that finished its task, is among them still, though it isn’t in the thread.
//
// Pure, so it runs under node:test: it reads the page’s state it’s given. Linear in the conversation’s agents and the
// thread’s speakers, never in its history.

/**
 * Whether an agent of the room is in the thread. A temporary agent is in only the thread its task runs in, and only while
 * it’s in the room; once one that stays has given its result, it’s also where it spoke, and where it answers now.
 * @param {any} child @param {any} se @param {Set<string>} named @param {string} threadId
 */
function isIn(child, se, named, threadId) {
  if (!child) return named.has(se.handle);
  if (child.topicId === threadId) return true;
  return Boolean(child.resulted) && (named.has(se.handle) || se.sideTurn?.threadId === threadId);
}

/**
 * The sessions in a topic thread now, in the order the thread met them: the agent it started with, those that spoke
 * there, then temporary agents at work there that haven’t spoken yet.
 * @param {{ threads: Record<string, any>, sessions: Record<string, any>, personas: Record<string, any> }} state
 * @param {string[]} speakers  every handle that ever posted in the thread (its header’s)
 * @param {string} threadId
 * @returns {any[]}
 */
export function agentsInThread(state, speakers, threadId) {
  const t = state.threads[threadId];
  const members = state.threads[t?.parentId]?.members ?? [];
  const named = new Set([t?.woke, ...speakers]);
  /** @type {Map<string, any>} */
  const here = new Map();
  for (const id of members) {
    const se = state.sessions[id];
    if (!se || se.retiredFork) continue;
    if (isIn(state.personas[se.personaId]?.child, se, named, threadId)) here.set(se.handle, se);
  }
  const order = new Set([t?.woke, ...speakers, ...here.keys()]);
  return [...order].flatMap((handle) => (here.has(handle) ? [here.get(handle)] : []));
}
