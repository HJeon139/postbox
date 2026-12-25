// The routes for one session (an agent in a conversation): adding one (#1620), Stop, delete, its run clock, Stop’s
// question about background jobs and a job’s own Stop (#129); and deleting a persona, which deletes its sessions
// (#208). Moved out of server/index.mjs, whose route() keeps one line that calls this.

import { placeAgent } from './agent-nesting.mjs';
import { removeChild } from './child-close.mjs';
import { joinConversation } from './conversation-join.mjs';
import { httpError } from './helpers.mjs';
import { clockAction } from './run-clock.mjs';

/** A route’s answer: its status and its JSON body. */
const done = (status, body) => ({ status, body });

/**
 * Answers a session route, or null when the path isn’t one.
 * @param {any} rt @param {string} path @param {string} method @param {any} body
 * @returns {Promise<{ status: number, body: any } | null>}
 */
export async function sessionRoute(rt, path, method, body) {
  let m;
  if ((m = path.match(/^\/api\/threads\/([^/]+)\/agents$/)) && method === 'POST') return done(201, addAgent(rt, m[1], body.personaId));
  if ((m = path.match(/^\/api\/sessions\/([^/]+)\/stop$/)) && method === 'POST') {
    rt.session(m[1]);
    const result = rt.requestStop(m[1], { jobs: body.jobs ?? null, turnId: body.turnId ?? null, subagent: body.subagent ?? null, end: body.end === true });
    return done(200, { ok: true, result: result ?? null });
  }
  if ((m = path.match(/^\/api\/sessions\/([^/]+)$/)) && method === 'DELETE') return done(200, removeChild(rt, m[1]) ?? rt.deleteSession(m[1]));
  // The Agents header’s −: the same delete, refused rather than erase the conversation if it’s the last agent (#1620).
  if ((m = path.match(/^\/api\/sessions\/([^/]+)\/remove$/)) && method === 'POST')
    return done(200, removeChild(rt, m[1]) ?? rt.deleteSession(m[1], { keepConversation: true }));
  // Where it sits in the Agents list: under another agent, or at the top, which makes a temporary agent a room agent (#2594).
  if ((m = path.match(/^\/api\/sessions\/([^/]+)\/under$/)) && method === 'POST') return done(200, placed(rt, m[1], body.under));
  // The agent’s run clock: start, pause, resume or stop (server/run-clock.mjs). Only with run clocks on; else no such route.
  if (rt.runClock && (m = path.match(/^\/api\/sessions\/([^/]+)\/clock$/)) && method === 'POST') return done(200, clockAction(rt, m[1], body));
  // Stop’s ask about background jobs, dismissed, and a background job’s own Stop (#129).
  if ((m = path.match(/^\/api\/sessions\/([^/]+)\/stop-ask$/)) && method === 'DELETE') {
    rt.dismissStopAsk(m[1]);
    return done(200, { ok: true });
  }
  if ((m = path.match(/^\/api\/sessions\/([^/]+)\/jobs\/([^/]+)\/stop$/)) && method === 'POST')
    return done(200, await rt.stopJob(m[1], decodeURIComponent(m[2])));
  // Deleting a persona (#208, Runtime.deletePersona), at once.
  if ((m = path.match(/^\/api\/personas\/([^/]+)$/)) && method === 'DELETE') return done(200, { handle: rt.deletePersona(m[1]).handle });
  return null;
}

/** placeAgent, with what it refuses as a 409 that says why. @param {any} rt @param {string} id @param {unknown} under */
function placed(rt, id, under) {
  if (under != null && typeof under !== 'string') throw httpError(400, '`under` must be an agent’s session id, or null for the top.');
  try {
    return placeAgent(rt, id, /** @type {string | null} */ (under ?? null));
  } catch (e) {
    throw httpError(409, /** @type {Error} */ (e).message);
  }
}

/**
 * The person adds an agent they have to a conversation, from the Agents header’s + (#1620): its session there, made
 * with a line saying it joined, or the one it already has. Asked from a topic thread, it joins the conversation.
 * @param {any} rt @param {string} threadId @param {unknown} personaId
 */
function addAgent(rt, threadId, personaId) {
  if (typeof personaId !== 'string' || !personaId) throw httpError(400, 'Pick an agent to add.');
  if (!rt.persona(personaId)) throw httpError(404, 'That agent doesn’t exist. It may have been deleted.');
  return joinConversation(rt, threadId, personaId, { brief: 'The person added you to this conversation.', line: true });
}
