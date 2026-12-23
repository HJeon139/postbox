// Where an agent sits in a room’s Agents list, which the person changes by dragging a row or from the selection bar
// (#2594; designs/architecture/child-sessions.md, “Nesting in the Agents list”). A room agent can be nested under
// another, which groups it there and lets that agent’s Stop stop it too; it never ends or leaves with that agent, and
// its replies go where they went. A temporary agent moved to the top becomes a room agent, keeping its session, its
// worktree as its folder, and its branch.

/** Why a room agent can’t go under this one, or null. @param {any} rt @param {any} se @param {string} underId @returns {string | null} */
function cantNest(rt, se, underId) {
  const under = rt.store.pending.session(underId);
  if (!under || under.threadId !== se.threadId) return 'That agent isn’t in this conversation.';
  if (under.id === se.id) return `${se.handle} can’t be nested under itself.`;
  if (rt.store.pending.persona(under.personaId)?.child)
    return `Can’t nest ${se.handle} under ${under.handle}: a temporary agent leaves the room, and ${se.handle} would go with it.`;
  for (let at = under; at; at = at.under ? rt.store.pending.session(at.under) : null)
    if (at.under === se.id) return `Can’t nest ${se.handle} under ${under.handle}, which is nested under it.`;
  return null;
}

/** Why a temporary agent can’t become a room agent now, or null. @param {any} rt @param {any} se @param {any} child */
function cantPromote(rt, se, child) {
  if (rt.delivery.leaving.has(se.id)) return `${se.handle} is already leaving the room.`;
  if (child.queued) return `${se.handle} waits for a place on its computer. Make it a room agent once it has started.`;
  if (child.batch) return `${se.handle} is one of several started together, whose starter waits for all of them.`;
  if (child.handed) return `${se.handle} is answering a message for its starter. Make it a room agent once it has answered.`;
  return null;
}

/**
 * The person moves an agent in the list: under another agent, or to the top with `under` null. A temporary agent moved
 * to the top becomes a room agent. Throws with what to do when the move can’t be made.
 * @param {any} rt @param {string} sessionId @param {string | null} underId @returns {{ ok: true, handle: string }}
 */
export function placeAgent(rt, sessionId, underId) {
  const se = rt.session(sessionId);
  const child = rt.store.pending.persona(se.personaId)?.child;
  if (child) {
    if (underId) throw new Error(`${se.handle} stays under the agent that started it. Make it a room agent first.`);
    const no = cantPromote(rt, se, child);
    if (no) throw new Error(no);
    promote(rt, se, child);
    return { ok: true, handle: se.handle };
  }
  const no = underId ? cantNest(rt, se, underId) : null;
  if (no) throw new Error(no);
  rt.sessions.update(sessionId, { under: underId ?? null });
  return { ok: true, handle: se.handle };
}

/** A temporary agent becomes a room agent: it no longer leaves when its task ends, and its starter is told. @param {any} rt @param {any} se @param {any} child */
function promote(rt, se, child) {
  rt.personas.unmarkChild(se.personaId);
  const by = rt.store.pending.session(child.by);
  if (by)
    rt.sessions.tell(
      by.id,
      `The person made ${se.handle} a room agent. It no longer works for you and won’t send you a result: @-mention it as any teammate. Its folder is still ${child.place?.folder ?? 'yours'}${child.place ? `, on the branch ${child.place.branch}` : ''}.`,
    );
}

/** The room agents nested under an agent, and theirs, whose turns its Stop stops too. @param {any} rt @param {string} sessionId @returns {string[]} */
export function nestedUnder(rt, sessionId) {
  const own = Object.values(rt.store.pending.sessions()).filter((/** @type {any} */ x) => x.under === sessionId);
  return own.flatMap((/** @type {any} */ x) => [x.id, ...nestedUnder(rt, x.id)]);
}

/** The person’s Stop on an agent stops the turns of the room agents nested under it too. @param {any} rt @param {string} sessionId */
export function stopNested(rt, sessionId) {
  for (const id of nestedUnder(rt, sessionId)) if (rt.turns.has(id)) rt.stop(id, { by: 'you', jobs: 'stop' });
}
