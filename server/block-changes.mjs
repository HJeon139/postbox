// Which block an agent’s update names: what update_block (block-update.mjs) and the files it carries (review-files.mjs,
// #2219) both need, so neither imports the other; and what it calls a block.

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

/** What a block’s stub calls it once it moved (#92): its title, or the start of what it asks. @param {any} b */
export const blockTitle = (b) => clip(String(b.title ?? b.statement ?? b.prompt ?? b.fallback ?? b.id).replace(/\s+/g, ' '), 80);
