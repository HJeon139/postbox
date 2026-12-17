// What a temporary agent gets where another agent would ask the person (#1614). It has its parent’s permissions, and its
// harness’s auto mode has judged the call by then, so little is left to ask. It comes and goes by itself, so nobody is
// asked for it: what’s left goes back to the agent that started it, which can do it under its own rules.

const BACK = 'Nobody is asked for a temporary agent. Do it another way, or say in your result what’s left, and the agent that started you can do it.';

/** Whether a session’s agent is a temporary one. @param {any} rt @param {string} sessionId */
export const isChild = (rt, sessionId) => Boolean(rt.persona(rt.s.sessions[sessionId]?.personaId)?.child);

/** The answer in place of a card. @param {string} why  a sentence */
export const noCard = (why) => ({ ok: false, allow: false, message: `${why} ${BACK}` });
