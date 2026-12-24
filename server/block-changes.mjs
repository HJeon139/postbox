// Which block an agent’s update names: what update_block (block-update.mjs) and the files it carries (review-files.mjs,
// #2219) both need, so neither imports the other; who acts on it; and what it calls a block.

import { clip } from './helpers.mjs';

/**
 * The newest valid block with this id that the session showed: in the thread the turn is in, else in the session’s
 * own, so a block it showed in the conversation can be updated from a turn in a side thread (#110).
 * @param {{ store: any }} apps @param {string} sessionId @param {string} id @param {string} threadId  where the turn speaks @param {any} se
 */
export function shownBy(apps, sessionId, id, threadId, se) {
  const mine = (t) => [...apps.store.pending.items(t)].reverse().find((x) => x.kind === 'block' && x.valid && x.block.id === id && x.sessionId === sessionId);
  const where = mine(threadId) ? threadId : se.threadId;
  return { where, existing: mine(where) };
}

/**
 * The block an update names, and the agent it’s updated as. An agent’s own comes first. Else, for a temporary agent, a
 * review the agent that started it showed, all the way up, as that agent could update it (#2417): most of what waits
 * for an agent with a queue is reviews of its own review, and a child given that work could only hand it back to apply.
 * Only a review, and only up the agents that started it: no other agent’s block, nor a question its parent asked.
 * @param {{ store: any }} apps @param {string} sessionId @param {string} id @param {string} threadId  where the turn speaks @param {any} se
 * @returns {{ where: string, existing: any, sessionId: string, se: any }}  sessionId and se: who the update is made as
 */
export function updatedAs(apps, sessionId, id, threadId, se) {
  const own = shownBy(apps, sessionId, id, threadId, se);
  if (own.existing) return { ...own, sessionId, se };
  for (const at of starters(apps, se)) {
    const theirs = shownBy(apps, at.id, id, threadId, at);
    if (theirs.existing?.block.type === 'review') return { ...theirs, sessionId: at.id, se: at };
  }
  return { ...own, sessionId, se };
}

/**
 * Whether a temporary agent still works for an agent that started it, as its update is written: it waits to be stored,
 * and meanwhile the person may have made it a room agent (#2417). @param {{ store: any }} apps @param {string} callerId
 * @param {string} asId  the agent the update is made as
 */
export function actsFor(apps, callerId, asId) {
  const caller = apps.store.pending.session(callerId);
  return Boolean(caller) && [...starters(apps, caller)].some((at) => at.id === asId);
}

/** The agents that started a temporary one, its parent first, while each is here. @param {{ store: any }} apps @param {any} se */
function* starters(apps, se) {
  const seen = new Set([se.id]);
  for (let at = starterOf(apps, se); at && !seen.has(at.id); at = starterOf(apps, at)) {
    seen.add(at.id);
    yield at;
  }
}

/**
 * The session of the agent that started a temporary one, while it’s here, else null. A child is started in its parent’s
 * conversation (children.mjs), so one recorded elsewhere is refused here too, and the boundary doesn’t rest on that.
 * @param {{ store: any }} apps @param {any} se
 */
function starterOf(apps, se) {
  const by = apps.store.pending.persona(se.personaId)?.child?.by;
  const starter = by ? apps.store.pending.session(by) : null;
  return starter && starter.threadId === se.threadId ? starter : null;
}

/** What a block’s stub calls it once it moved (#92): its title, or the start of what it asks. @param {any} b */
export const blockTitle = (b) => clip(String(b.title ?? b.statement ?? b.prompt ?? b.fallback ?? b.id).replace(/\s+/g, ' '), 80);
