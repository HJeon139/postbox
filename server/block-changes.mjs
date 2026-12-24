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
 * A temporary agent is refused when it, or an agent between it and the author, reviews the review: a reviewer doesn’t
 * also act as its author, nor through a helper it started.
 * @returns {{ where: string, existing: any, sessionId: string, se: any, refused: string | null }}  sessionId and se: who
 *   the update is made as
 */
export function updatedAs(apps, sessionId, id, threadId, se) {
  const own = shownBy(apps, sessionId, id, threadId, se);
  if (own.existing) return { ...own, sessionId, se, refused: null };
  const chain = [se];
  for (const at of starters(apps, se)) {
    const theirs = shownBy(apps, at.id, id, threadId, at);
    const it = theirs.existing;
    if (it?.block.type === 'review') return { ...theirs, sessionId: at.id, se: at, refused: reviewerRefused(it, chain) };
    chain.push(at);
  }
  return { ...own, sessionId, se, refused: null };
}

/**
 * Whether an agent reviews a review: it’s named to approve it, or it gave its word on it. Such an agent never acts as
 * the review’s author (#2417), since an author doesn’t approve its own review (review-required.mjs), nor settle what
 * its reviewers asked of it for them. @param {any} it  the review’s item @param {string} personaId
 */
const reviews = (it, personaId) =>
  Boolean(it.required?.some((/** @type {any} */ r) => r.who === personaId) || it.reviews?.some((/** @type {any} */ r) => r.personaId === personaId));

/**
 * Whether a temporary agent updated this review as its author (#2417), or started, at any depth, one that did. It’s
 * then the review’s author as much as the agent that showed it, which doesn’t approve its own review: it can’t give its
 * word on it, nor be named to approve it. @param {any} it  the review’s item @param {string} personaId
 */
export const actedAsAuthor = (it, personaId) => Boolean(it.actedBy?.includes(personaId));

/**
 * The agents that acted as a review’s author, with each on this chain: a temporary agent’s update is made through every
 * agent between it and the author, so each of them acted too. @param {any} it @param {string[]} personaIds
 */
export function actedBy(it, personaIds) {
  const added = personaIds.filter((p) => !actedAsAuthor(it, p));
  return added.length ? [...(it.actedBy ?? []), ...added] : it.actedBy;
}

/**
 * What a temporary agent hears when it, or an agent between it and the review’s author, reviews the review, else
 * null. @param {any} it  the review’s item @param {any[]} chain  the sessions from the temporary agent up to the author,
 * not including it
 */
export function reviewerRefused(it, chain) {
  const [self, ...between] = chain;
  const as = `@${it.handle}, its author`;
  if (reviews(it, self.personaId))
    return `Nothing was changed: you review ${it.block.id}, so you can’t also update it as ${as}. Give your word on it with review_block, and say in your result what you’d change.`;
  const by = between.find((at) => reviews(it, at.personaId));
  if (!by) return null;
  return `Nothing was changed: @${by.handle}, which you work for, reviews ${it.block.id}, so you can’t update it as ${as}. Say in your result what you’d change.`;
}

/**
 * The sessions from a temporary agent up to the agent its update is made as, not including that agent, as the update
 * is written; null when that agent no longer started it: it may leave while the update waits to be stored, or the
 * person may make the temporary agent, or one between, a room agent (#2417). @param {{ store: any }} apps
 * @param {string} callerId @param {string} asId  the agent the update is made as
 */
export function chainTo(apps, callerId, asId) {
  const caller = apps.store.pending.session(callerId);
  if (!caller) return null;
  const chain = [caller];
  for (const at of starters(apps, caller)) {
    if (at.id === asId) return chain;
    chain.push(at);
  }
  return null;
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
