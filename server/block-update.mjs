// An agent’s updates to the blocks it showed (update_block), and the person’s answers it has read: when an answer is
// read (answerDelivered, #123); update_block’s refusal over one it hasn’t is in server/block-unread.mjs. Moved out of
// server/blocks.mjs, which keeps the person’s answer (act).

import { THREADS_APART, takeEntries, updateKind, updateRefused } from '../shared/block-updates.mjs';
import { ASKING, validateBlock } from '../shared/catalog.mjs';
import { LIMITS } from '../shared/limits.mjs';
import { validateSent } from '../shared/review-content.mjs';
import { reviewState } from '../shared/review-states.mjs';
import { shownBy, updatedAs } from './block-changes.mjs';
import { answerWaits, unreadAnswer } from './block-unread.mjs';
import { planOf, saver, written } from './block-written.mjs';
import { echoedId } from './helpers.mjs';
import { ownedAuthors } from './review-authors.mjs';
import { takeRequired } from './review-required.mjs';
import { updateReview } from './review-updated.mjs';

/**
 * An answer is read once its event starts one of the agent’s turns (#123). While the agent works, the event waits
 * in its turn’s queue, and until it’s delivered, update_block can’t reopen the block over it. A review takes several
 * sends on one revision (#2215), so it’s read once the last of them is: one still waiting is the answer’s newest. Read
 * as written, since the answer may be held behind a commit when its turn starts.
 * @param {string} threadId @param {any} message  a message starting a turn
 */
export function answerDelivered(apps, threadId, message) {
  if (message.kind !== 'event' || !message.blockItemId) return;
  const it = apps.store.pending.item(threadId, message.blockItemId);
  if (it?.answer?.read === false && it.answer.revision === message.event.revision && !answerWaits(apps, it, message.turnId))
    apps.threads.patchItem(threadId, it.id, { answer: { ...it.answer, read: true } });
}

/** @typedef {{ ok: boolean, message: string, asksNoOne?: boolean, left?: string }} Answer */
/**
 * update_block { block }, for the session’s turn. Its closure in Runtime.toolsFor read turn, se(), threadId() and
 * endSegment(), so they come as parameters. left: what a host’s agent must still hear, which read “sent” before this.
 * @param {any} apps @param {string} sessionId @param {{ block: any }} args @param {any} at
 * @param {import('./review-files.mjs').GivenFiles} [given]  a review’s files, read for this
 *   update (#780); held is set once the item holds them, so keptIfShown keeps them (#828)
 * @returns {Answer | Promise<Answer>}  a review’s once its comments are stored
 */
export function updateBlock(apps, sessionId, { block }, at, given = {}) {
  const kind = kindOf(block, given);
  if (kind === 'withdraw') return withdraw(apps, sessionId, block, at);
  if (kind === 'outcome') return recordOutcome(apps, sessionId, block, at);
  const { names, whole, entries, wrong, partial, v } = wholeOf(apps, block, kind);
  if (v && !v.ok) return { ok: false, message: updateRefused(v.errors, block) };
  const { threadId, se } = at;
  const id = String(whole.id ?? '');
  // A temporary agent’s update may be to a review of the agent that started it, and is made as that agent (#2417).
  const { where, existing: found, sessionId: as, refused } = updatedAs(apps, sessionId, id, threadId(), se());
  if (!found) return notShown(apps, sessionId, id);
  if (refused) return { ok: false, message: refused };
  // Only a review’s author decides who must approve it (#2417): a child naming itself could approve its parent’s review.
  if (as !== sessionId && names !== null)
    return { ok: false, message: `Only @${found.handle}, which showed ${id}, decides who must approve it. Send the update without required.` };
  const { type } = found.block;
  if (partial && type !== 'review') return { ok: false, message: `${kind} is for a review; ${id} is ${/^[aeiou]/.test(type) ? 'an' : 'a'} ${type}.` };
  if (whole.type !== undefined && type !== whole.type) return { ok: false, message: 'An update can’t change a block’s type.' };
  // Any other update asks again, so it reopens a block you already answered. Not over an answer the agent hasn’t
  // read (#123): the person would see it vanish, and the agent would never learn what it erased.
  if (type === 'review')
    return updateReview(
      apps,
      as,
      found.id,
      { ...at, where, se: as === sessionId ? se : () => apps.store.pending.session(as) },
      { block: v?.block, alone: kind === 'threads', entries, wrong, names, given, caller: as === sessionId ? null : sessionId },
    );
  if (found.answered && found.answer?.read === false) return unreadAnswer(apps, sessionId, where, found);
  return written(apps, { ...at, where, save: saver(apps, where, found.id) }, found, v?.block, planOf(apps, found, v?.block, { given }));
}

/** The kind of update, judged as the agent sent it: a review’s files came off the block in blockFiles (#2746). @param {any} block @param {{ files?: any[] }} given */
const kindOf = (block, given) => updateKind(given.files ? { ...block, files: given.files } : block);

/**
 * An update’s parts, and the catalog’s answer for its whole block. Threads or files alone change a review as it is, so
 * there’s no whole block to check. @param {any} apps @param {any} block @param {string} kind
 */
function wholeOf(apps, block, kind) {
  const { block: sent, names } = takeRequired(block);
  const { block: whole, entries, wrong } = takeEntries(sent);
  const partial = kind === 'threads' || kind === 'files';
  return { names, whole, entries, wrong, partial, v: partial ? null : validateSent(whole, { imageOrigins: apps.config.imageOrigins }) };
}

/**
 * Whether update_block refuses the whole block it was sent as invalid, before it looks for the one it updates.
 * block-diagrams.mjs parses an update’s diagrams only when it doesn’t, so an invalid one gets one refusal, not a second
 * once its diagram is fixed. A withdrawal or an outcome is checked against the block it closes or reports on.
 * @param {any} apps @param {any} block @param {{ files?: any[] }} [given]
 */
export function invalidUpdate(apps, block, given = {}) {
  const kind = kindOf(block, given);
  if (kind === 'withdraw' || kind === 'outcome') return false;
  const { v } = wholeOf(apps, block, kind);
  return Boolean(v && !v.ok);
}

/**
 * update_block with outcome reports a result, not a question (#94): it goes under the person’s answer, the block
 * stays answered, and nobody is asked again. { id, outcome } is enough: the rest is the block the person answered,
 * and any other field sent is only compared with it, to say it wasn’t applied (#330).
 * @param {any} apps @param {string} sessionId @param {Record<string, any>} block
 * @param {{ se: () => any, threadId: () => string }} at
 */
function recordOutcome(apps, sessionId, block, { se, threadId }) {
  const id = String(block.id ?? '');
  const { where, existing } = shownBy(apps, sessionId, id, threadId(), se());
  if (!existing) return notShown(apps, sessionId, id);
  if (block.type !== undefined && block.type !== existing.block.type) return { ok: false, message: 'An update can’t change a block’s type.' };
  // An old review’s off-rule authors read as its agent’s (#1143), so its outcome isn’t refused for them.
  const owned = ownedAuthors(existing).block;
  const v = validateBlock({ ...owned, outcome: block.outcome }, { imageOrigins: apps.config.imageOrigins });
  if (!v.ok) return { ok: false, message: `The update was invalid and wasn’t applied: ${v.errors.join(' ')}` };
  // Nor under a dismissal: the person said the block isn’t needed, so there’s no answer to report on.
  if (existing.closed?.by === 'person' || (existing.closed && !existing.answer))
    return { ok: false, message: `${existing.answer ? 'The person dismissed' : 'You withdrew'} ${id}, so it has no answer to report on.` };
  // An accepted review takes one with no answer of the person’s: its reviewers were all agents (#2221).
  const accepted = existing.block.type === 'review' && reviewState(existing) === 'accepted';
  if (!existing.answer && !accepted) return { ok: false, message: OUTCOME_LATER(id, 'The update wasn’t applied.') };
  // Nor over an answer the agent hasn’t read (#123): it can’t know what came of an answer it hasn’t seen, and
  // “Deleted.” could land under a Cancel.
  if (existing.answer?.read === false) return unreadAnswer(apps, sessionId, where, existing, true);
  const { id: _id, outcome, revision: _revision, ...sent } = block;
  const changed = Object.keys(sent).filter((k) => JSON.stringify(sent[k]) !== JSON.stringify(existing.block[k]));
  const differ = changed.filter((k) => k !== 'threads');
  const apart = changed.includes('threads') && sent.threads !== null ? ` ${THREADS_APART}` : '';
  // Not a new revision: the draft the person answered is unchanged, and an answered block can’t be answered again.
  apps.threads.patchItem(where, existing.id, { block: { ...owned, outcome }, updatedAt: Date.now() });
  return {
    ok: true,
    message: `Recorded the outcome ${existing.answer ? `under the person’s answer to ${id}; it stays answered` : `on ${id}; it stays accepted`}.${differ.length ? ` Your other changes (${differ.join(', ')}) weren’t applied: an answered block keeps the question the person answered. To ask again, update it without outcome.` : ''}${apart}`,
  };
}

/**
 * Why there’s no block of the session’s with that id. With no forks (#228), a topic thread’s agent is the
 * conversation’s own session, so there’s no longer a block it showed under another session (#216).
 * @param {any} _apps @param {string} _sessionId @param {string} id
 */
function notShown(_apps, _sessionId, id) {
  return { ok: false, message: `There’s no block with id ${echoedId(id)} to update. Use show_block to add it.` };
}

/**
 * update_block { block: { id, withdraw } }: the agent closes a block that asks, answered or not, and says why (#106).
 * It stops waiting on the person and reads as closed, with who closed it and why. Nothing is deleted: the block keeps
 * what it asked, and any answer.
 * @param {any} apps @param {string} sessionId @param {any} block @param {{ se: () => any, threadId: () => string }} at
 */
function withdraw(apps, sessionId, block, { se, threadId }) {
  const id = String(block.id ?? '');
  const reason = typeof block.withdraw === 'string' ? block.withdraw.trim() : '';
  if (!reason || reason.length > LIMITS.outcome)
    return { ok: false, message: `withdraw is why you’re closing the block, as text up to ${LIMITS.outcome} characters: the person reads it on the block.` };
  const { where, existing } = shownBy(apps, sessionId, id, threadId(), se());
  if (!existing) return notShown(apps, sessionId, id);
  if (!ASKING.has(existing.block.type)) return { ok: false, message: `${id} doesn’t ask anything, so there’s nothing to withdraw. Update it instead.` };
  if (existing.closed)
    return { ok: false, message: `${id} is already closed: ${existing.closed.by === 'person' ? 'the person dismissed it' : 'you withdrew it'}.` };
  // Not over an answer the agent hasn’t read (#123): it would close a block without knowing what the person said.
  if (existing.answer?.read === false) return unreadAnswer(apps, sessionId, where, existing);
  const s = se();
  apps.threads.patchItem(where, existing.id, { answered: true, closed: { by: 'agent', handle: s.handle, reason, at: Date.now() } });
  // It no longer waits on the person, so its agent doesn’t need them for it (card-needs.mjs listens).
  apps.bus.emit('block.withdrawn', { se: s, itemId: existing.id });
  return {
    ok: true,
    message: `Withdrew block ${id}. The person sees it closed, with your reason, and it no longer waits on them.${block.threads == null ? '' : ` ${THREADS_APART}`}`,
  };
}

/** How an agent’s history tells a closed block (#106): who closed it, and why. @param {any} it */
export const closedText = (it) =>
  it.closed.by === 'person'
    ? 'The person dismissed it.'
    : `${it.answer ? `The person answered: ${it.answer.voice}. ` : ''}@${it.closed.handle} withdrew it: ${it.closed.reason}`;

/** Why an outcome was refused on a block nobody has answered yet (#94). @param {string} id @param {string} what */
export const OUTCOME_LATER = (id, what) =>
  `${what} outcome reports the result of the person’s answer, and ${id} hasn’t been answered yet. Send the block without outcome, and set outcome with update_block once they’ve answered.`;
