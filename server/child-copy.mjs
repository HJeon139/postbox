// Temporary copies of room agents (designs/architecture/child-sessions.md, “Temporary copies of room agents”): start_agent
// can name a persona in the room, or the agent itself, and the child runs with that persona’s instructions, harness, model
// and effort. A child otherwise has no instructions but its task, so an agent that wanted @critic’s review in a child had
// to retell what @critic is for, or wake @critic. Managed Agents can start a predefined agent, or a copy of itself.
//
// It is still a child: a temporary name, a snapshot of its parent’s folder, one task, its result to its parent. What it may
// do is that persona’s, narrowed to its parent’s (the owner, 17 December 2026; narrowed, child-grants.mjs), so it can do
// no more than the agent that started it, which is why it needs no card. It has none of that persona’s sessions or
// memory: it starts from its task.

/** Words an agent uses for itself in `agent`. */
const SELF = new Set(['you', 'me', 'self', 'myself', 'yourself']);

/**
 * The persona a child copies, by the name its parent gave: one in the room, or the parent itself. A string says why not.
 * @param {any} rt @param {any} se  its parent’s session @param {any} parent @param {unknown} agent @returns {any | string | null}
 */
export function copyOf(rt, se, parent, agent) {
  const handle = String(agent ?? '')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();
  if (!handle) return null; // left out, as a blank `harness` or `model` is
  const room = rt.sessions.pendingIn(rt.threads.conversationToWrite(se.threadId));
  // Handles keep the case they were made with and are unique ignoring it, so each comparison ignores case too (#2516).
  const named = (/** @type {any} */ x) => String(x.handle ?? '').toLowerCase() === handle;
  // An agent that means itself says “you” (the tool’s own wording, #2516); a room agent with that handle still wins.
  const itself = named(se) || (SELF.has(handle) && !room.some(named));
  if (itself) return parent.child ? 'You’re a temporary agent, with no instructions to copy. Leave `agent` out.' : parent;
  const found = room.find(named);
  const persona = found && rt.store.pending.persona(found.personaId);
  if (persona && !persona.child) return persona;
  const names = room.flatMap((/** @type {any} */ x) => (rt.store.pending.persona(x.personaId)?.child ? [] : [x.handle]));
  return `There’s no agent called ${handle} in this room to copy. Name one of ${names.join(', ')}, or yourself.`;
}
