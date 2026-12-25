// Where an agent sits in a room’s Agents list, which the person changes by dragging a row or from the selection bar
// (#2594; designs/architecture/child-sessions.md, “Nesting in the Agents list”). A room agent can be nested under
// another, which groups it there and lets that agent’s Stop stop it too; it never ends or leaves with that agent, and
// its replies go where they went. A temporary agent moved to the top becomes a room agent, keeping its session, its
// worktree as its folder, and its branch.

import { disarmIdle } from './child-stay.mjs';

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
  // Its copy was moved between computers, which only a temporary agent’s end undoes (#2592).
  // One that stays has finished its task, and is ended rather than waited for (child-stay.mjs).
  const wait = child.resulted ? 'End it when you’re done with it' : 'Let it finish';
  if (child.back)
    return `${se.handle} works in a copy on another computer than its starter’s, and its branch comes back when it leaves. ${wait}, then start a room agent there.`;
  if (child.hostsCopy) return `${se.handle} works in a copy of a host’s project here, whose setup its harness is kept from loading. ${wait}.`;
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

/**
 * A promoted agent’s description says who started it, not whom it works for; what it was started for stays, for whoever
 * reads its settings. A copy of its own starter says so plainly. @param {unknown} description
 */
export function promotedDescription(description) {
  return String(description ?? '')
    .replace(/^Working for /, 'Started by ')
    .replace(/^A copy of (@[^,]+), working for (@[^:]+): /, (_, copy, by) => `Started by ${by}, as a copy of ${copy === by ? 'itself' : copy}: `);
}

/** A temporary agent becomes a room agent: it no longer leaves when its task ends, and its starter is told. @param {any} rt @param {any} se @param {any} child */
function promote(rt, se, child) {
  const by = rt.store.pending.session(child.by);
  const persona = rt.store.pending.persona(se.personaId);
  rt.personas.unmarkChild(se.personaId, { description: promotedDescription(persona?.description) }); // its stay, result and idle time go with its child record
  disarmIdle(se.id);
  // Its brief was a temporary agent’s: one task, whose last words reach its starter. Its rules stay: its folder is still
  // its own copy, and its starter’s folder still its starter’s.
  rt.sessions.update(se.id, { brief: roomBrief(se.handle, by?.handle ?? 'the agent that started you', child.place) });
  if (by)
    rt.sessions.tell(
      by.id,
      `The person made ${se.handle} a room agent. It no longer works for you and won’t send you a result: @-mention it as any teammate. Its folder is still ${child.place?.folder ?? 'yours'}${child.place ? `, on the branch ${child.place.branch}` : ''}.`,
    );
}

/**
 * What a temporary agent made a room agent is told from then on, in place of its brief as a temporary agent.
 * @param {string} handle @param {string} by  its starter’s handle @param {any} place  its worktree, or null
 */
const roomBrief = (handle, by, place) =>
  `The person made you, ${handle}, a room agent in this conversation. ${by} started you for a task, and no longer waits for your result: you’re a teammate here, who answers whoever @-mentions you and stays when a turn ends.${
    place
      ? ` Your folder, ${place.folder}, is still your own copy of ${by}’s, on the branch ${place.branch}. Nothing commits it for you now: commit what you want kept there, and tell whoever needs it the branch.`
      : ''
  }`;

/** The room agents nested right under an agent. @param {any} rt @param {string} sessionId @returns {string[]} */
const nestedUnder = (rt, sessionId) => Object.values(rt.store.pending.sessions()).flatMap((/** @type {any} */ x) => (x.under === sessionId ? [x.id] : []));

/**
 * How many running jobs the room agents nested under it have, at any depth, as `jobsOf` counts one agent’s, since a
 * Stop’s answer about jobs reaches them too. @param {any} rt @param {string} sessionId @param {(id: string) => number} jobsOf
 * @returns {number}
 */
export function nestedJobs(rt, sessionId, jobsOf) {
  let n = 0;
  for (const id of nestedUnder(rt, sessionId)) n += jobsOf(id) + nestedJobs(rt, id, jobsOf);
  return n;
}

/**
 * The person’s Stop on an agent is a Stop on each room agent nested under it too, with their answer about background
 * jobs, and so on down: each one’s own Stop stops those under it. @param {any} rt @param {string} sessionId
 * @param {'stop' | 'keep' | null} jobs
 */
export function stopNested(rt, sessionId, jobs) {
  for (const id of nestedUnder(rt, sessionId)) rt.requestStop(id, { jobs });
}
