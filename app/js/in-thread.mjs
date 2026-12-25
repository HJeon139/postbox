// Who is in a topic thread now (#228, #1614, #2584): the conversation’s agents that started it or spoke there, and the
// temporary agents at work there. A thread keeps no list of its agents, and its speakers include agents that have left,
// so this filters them. It’s pure, for node:test, and linear in the agents and speakers, never in the thread’s history.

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
    // A temporary agent is in only the thread its task runs in, and only while it’s in the room.
    const child = state.personas[se.personaId]?.child;
    if (child ? child.topicId === threadId : named.has(se.handle)) here.set(se.handle, se);
  }
  const order = new Set([t?.woke, ...speakers, ...here.keys()]);
  return [...order].flatMap((handle) => (here.has(handle) ? [here.get(handle)] : []));
}
