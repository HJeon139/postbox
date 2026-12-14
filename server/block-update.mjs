// An agent’s updates to the blocks it showed (update_block), and the person’s answers it has read: when an answer is
// read (answerDelivered, #123); update_block’s refusal over one it hasn’t is in server/block-unread.mjs. Moved out of
// server/blocks.mjs, which keeps the person’s answer (act).

import { THREADS_APART, takeEntries, updateKind, updateRefused } from '../shared/block-updates.mjs';
import { ASKING, validateBlock } from '../shared/catalog.mjs';
import { LIMITS } from '../shared/limits.mjs';
import { validateSent } from '../shared/review-content.mjs';
import { reviewState } from '../shared/review-states.mjs';
import { appCodeOf } from './apps.mjs';
import { shownBy } from './block-changes.mjs';
import { answerWaits, unreadAnswer } from './block-unread.mjs';
import { written } from './block-written.mjs';
import { echoedId } from './helpers.mjs';
import { ownedAuthors } from './review-authors.mjs';
import { addRequired, takeRequired } from './review-required.mjs';
import { unreadOn } from './review-status.mjs';
import { toldText } from './review-told.mjs';
import { reviewUpdate } from './review-update.mjs';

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

/**
 * update_block { block }, for the session’s turn. Its closure in Runtime.toolsFor read turn, se(), threadId() and
 * endSegment(), so they come as parameters. left: what a host’s agent must still hear, which read “sent” before this.
 * @param {any} apps @param {string} sessionId @param {{ block: any }} args @param {any} at
 * @param {import('./review-files.mjs').GivenFiles} [given]  a review’s files, read for this
 *   update (#780); held is set once the item holds them, so keptIfShown keeps them (#828)
 * @returns {{ ok: boolean, message: string, asksNoOne?: boolean, left?: string }}
 */
export function updateBlock(apps, sessionId, { block }, at, given = {}) {
  const kind = updateKind(block);
  if (kind === 'withdraw') return withdraw(apps, sessionId, block, at);
  if (kind === 'outcome') return recordOutcome(apps, sessionId, block, at);
  const { block: sent, names } = takeRequired(block);
  const { block: whole, entries, wrong } = takeEntries(sent);
  const v = kind === 'threads' ? null : validateSent(whole, { imageOrigins: apps.config.imageOrigins });
  if (v && !v.ok) return { ok: false, message: updateRefused(v.errors, block) };
  const { threadId, se } = at;
  const id = String(whole.id ?? '');
  const { where, existing: found } = shownBy(apps, sessionId, id, threadId(), se());
  if (!found) return notShown(apps, sessionId, id);
  const { type } = found.block;
  if (kind === 'threads' && type !== 'review')
    return { ok: false, message: `threads is for a review; ${id} is ${/^[aeiou]/.test(type) ? 'an' : 'a'} ${type}.` };
  if (whole.type !== undefined && type !== whole.type) return { ok: false, message: 'An update can’t change a block’s type.' };
  // Any other update asks again, so it reopens a block you already answered. Not over an answer the agent hasn’t
  // read (#123): the person would see it vanish, and the agent would never learn what it erased.
  if (found.answered && found.answer?.read === false) return unreadAnswer(apps, sessionId, where, found);
  if (type !== 'review') return written(apps, { ...at, where }, found, v?.block, { given, reviews: {} });
  const list = addRequired(apps, se(), found, names);
  if (list.message) return { ok: false, message: `${list.message} The update wasn’t applied.` };
  const alone = kind === 'threads';
  const { threads: _t, ...asItIs } = found.block;
  const { existing, block: next, reviews, told } = reviewUpdate(found, v?.block ?? asItIs, entries, unreadOn(apps, sessionId, found));
  const errors = keptErrors(apps, next);
  if (errors.length) return { ok: false, message: `The update wasn’t applied: ${errors.join(' ')}` };
  const { wrote, ...done } = written(apps, { ...at, where }, existing, next, { given, reviews, required: list.required, alone });
  if (!done.ok) return done;
  const { note, left } = toldText(told, wrong, wrote);
  const app = alone && existing.block.format === 'app' && appCodeOf(apps, existing.block.appId) !== existing.appCode ? newCodeText(existing) : '';
  return { ...done, message: `${done.message}${note}${app}${list.note ?? ''}`, ...(left || app ? { left: `${left}${app}`.trim() } : {}) };
}

/**
 * What an agent that changed only threads is told when its review isn’t on the app’s code as it is. An open review is,
 * since new code is its next revision (app-review.mjs), but not one that’s closed, or in another conversation than the
 * app, nor one from before its code was recorded (#2214), which may be. @param {any} it
 */
const newCodeText = (it) =>
  ` The app ${it.appCode === undefined ? 'may have' : 'has'} changed since revision ${it.revision ?? 1}: send the whole block to ask about it.`;

/** Why a review, as its update leaves it, can’t be written: the catalog’s reasons. @param {any} apps @param {any} block */
function keptErrors(apps, block) {
  const v = validateBlock(block, { imageOrigins: apps.config.imageOrigins });
  return v.ok ? [] : v.errors;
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
