// An agent’s updates to the blocks it showed (update_block), and the person’s answers it has read: when an answer is
// read (answerDelivered, #123); update_block’s refusal over one it hasn’t is in server/block-unread.mjs. Moved out of
// server/blocks.mjs, which keeps the person’s answer (act).

import { changedKeys, THREADS_APART, takeEntries, updateKind, updateRefused } from '../shared/block-updates.mjs';
import { ASKING, followsConversation, validateBlock } from '../shared/catalog.mjs';
import { LIMITS } from '../shared/limits.mjs';
import { validateSent } from '../shared/review-content.mjs';
import { reviewState } from '../shared/review-states.mjs';
import { appCodeOf } from './apps.mjs';
import { shownBy } from './block-changes.mjs';
import { answerWaits, unreadAnswer } from './block-unread.mjs';
import { clip, echoedId } from './helpers.mjs';
import { stampSteps } from './progress-steps.mjs';
import { ownedAuthors } from './review-authors.mjs';
import { notPlaced, tidySoon } from './review-copies.mjs';
import { revisedFiles, sameFiles } from './review-files.mjs';
import { keptReview } from './review-kept.mjs';
import { addRequired, takeRequired } from './review-required.mjs';
import { rereview } from './review-rereview.mjs';
import { notKept, pastWith } from './review-revisions.mjs';
import { skipsOf } from './review-skips.mjs';
import { standsText } from './review-stands.mjs';
import { unreadOn } from './review-status.mjs';
import { toldText } from './review-told.mjs';
import { nextTurn } from './review-turns.mjs';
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
 * Reopening an answered review keeps a receipt of that answer: what it was, for which revision, and when, so the person
 * can see it was for an earlier revision and answer this one (#518). The review hides it once they answer again.
 * @param {any} existing  the block item being updated
 */
function priorAnswerOf(existing) {
  // Only a review draws it (app/js/review-receipt.mjs), so only a review keeps it.
  const a = existing.answered && existing.block.type === 'review' ? existing.answer : null;
  if (!a) return {};
  return { priorAnswer: { action: a.action, ...(a.values?.verdict ? { verdict: a.values.verdict } : {}), revision: a.revision ?? 1, at: a.at } };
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

/**
 * An update as it’s written: in place when it asks nothing new, or else as the next revision.
 * @param {any} apps @param {any} at  updateBlock’s, with where: the thread the block is in @param {any} existing
 * @param {any} block  the update, checked
 * @param {{ given: import('./review-files.mjs').GivenFiles, reviews: Record<string, any>, required?: any[], alone?: boolean }} with_
 *   alone: it changes only a review’s threads, so it’s never a revision
 * @returns {{ ok: boolean, message: string, wrote?: boolean, asksNoOne?: boolean }}  wrote: false when it changed nothing
 */
function written(apps, { where, se, turn, threadId, endSegment }, existing, block, { given, reviews, required, alone = false }) {
  const now = Date.now();
  // One that asks nothing new (inPlace) is written in place: the block stays as it is, waiting, answered or closed.
  const { files, newFiles, skips, refused } = alone ? NO_FILES : reviewFiles(apps, where, block, existing, given);
  if (refused) return { ok: false, message: `The update wasn’t applied: ${refused}` };
  const kept = newFiles ? null : keptAsItIs(apps, { where, se, turn }, existing, block, { now, reviews, skips, required });
  if (kept) {
    if (given.files) given.held = true;
    return kept;
  }
  const patch = revisionOf(apps, where, existing, block, { turn, now, files, reviews, required });
  if ('ok' in patch) return /** @type {any} */ (patch);
  // Both ways below write the patch, and with it the images, onto the item (#828).
  if (given.files) given.held = true;
  if (!followsConversation(block)) {
    asked(apps, { se, turn }, existing, patch, where, 'patchItem');
    return { ok: true, message: `Updated block ${block.id}.` };
  }
  // It asks again, so it comes to the newest point, where the person will look for it (#92). Text the turn writes
  // next goes after it, when it’s in the turn’s own thread.
  if (where === threadId()) endSegment();
  const moved = asked(apps, { se, turn }, existing, patch, where, 'bringForward', { what: 'block', title: blockTitle(block) });
  return { ok: true, message: askedAgain(apps, where, existing.id, moved) };
}

/**
 * The next revision of a block that asks again, as it’s written, or why its history couldn’t be kept.
 * @param {any} apps @param {string} where @param {any} existing @param {any} block  the update, checked
 * @param {{ turn: any, now: number, files: any, reviews: Record<string, any>, required?: any[] }} given  required: the reviewers it names, for a review that named none
 * @returns {Record<string, any>}
 */
export function revisionOf(apps, where, existing, block, { turn, now, files, reviews, required }) {
  /** @type {Record<string, any>} */
  const patch = { block, answered: false, answer: null, closed: null, revision: (existing.revision ?? 1) + 1, updatedAt: now, ...files, ...reviews };
  Object.assign(patch, priorAnswerOf(existing));
  if (block.type === 'review')
    try {
      // Its reviewers are asked anew.
      Object.assign(
        patch,
        { past: pastWith(apps.store, where, existing, block, { ...existing, ...files }), revisedAt: now, asked: {} },
        required ? { required } : {},
      );
    } catch (e) {
      return notKept(existing, e);
    }
  if (block.type === 'progress') Object.assign(patch, stampSteps(existing, block, now));
  // Asking again belongs to this turn, so its end shows the person this agent needs them (#69).
  if (ASKING.has(block.type) && turn) patch.turnId = turn.id;
  return patch;
}

/**
 * What the agent is told of an update that asks again: that it moved, and for a review, whom it waits on.
 * @param {any} apps @param {string} where @param {string} itemId @param {any} moved
 */
function askedAgain(apps, where, itemId, moved) {
  const it = apps.store.pending.item(where, itemId);
  const { block } = it;
  if (block.type !== 'review') return `Updated block ${block.id}${moved ? '; it asks again at the newest point in the conversation' : ''}.`;
  return `Updated block ${block.id} to revision ${it.revision}${moved ? ', at the newest point in the conversation' : ''}. ${standsText(apps.store, it, it.handle)}`;
}

/**
 * Writes an update with the threads' `method` (patchItem, or bringForward with its `how`), and when it asks again for
 * the running turn, offers it as that turn's need from now, as a block the turn just showed is (#1748, card-needs.mjs
 * offerShown): the agent read the answer mid-turn and asks something new. Returns what the write returned.
 * @param {any} apps @param {{ se: () => any, turn: any, after?: any }} by  after: a turn still changing what’s
 *   reviewed, whose end the agents’ asks wait for @param {any} existing @param {any} patch @param {string} where
 * @param {'patchItem' | 'bringForward'} method @param {any[]} how
 */
export function asked(apps, { se, turn, after }, existing, patch, where, method, ...how) {
  // A revision over a reviewer’s threads asks it to re-review (#2216), once the revision is written.
  const again = rereview(apps, se(), { ...existing, required: patch.required ?? existing.required }, patch, where, { after });
  const next = patch.block.type === 'review' ? nextTurn(apps, where, { ...existing, ...patch }, turn, { after }) : null;
  const done = apps.threads[method](where, existing.id, ...how, { ...patch, ...next?.patch });
  again();
  if (next) next.ask();
  else if (patch.turnId && ASKING.has(patch.block.type)) apps.bus.emit('block.asking', { se: se(), item: { ...existing, ...patch }, threadId: where });
  return done;
}

/** What an update with nothing to read besides its block has. @type {{ files: any, newFiles: boolean, skips: Record<string, any>, refused?: string | null }} */
const NO_FILES = { files: null, newFiles: false, skips: {} };

/**
 * What a review reads besides its text on an update: its files (#780, #2219), the update’s list or the last revision’s,
 * with what it replaces kept for the diff; or, for an app review, the code of the app it reviews, which the item
 * keeps (appCode, apps.mjs) since a new one is the next revision (#2214). newFiles: whether the person sees something new.
 * skips: what the update changes in the files the review was shown without (#2219), and in its records of the same
 * files, which alone is no revision.
 * Not a review: nothing to keep.
 * @param {any} apps @param {string} where @param {any} block @param {any} existing @param {import('./review-files.mjs').GivenFiles} given
 * @returns {{ files: any, newFiles: boolean, skips: Record<string, any>, refused?: string | null }}  refused: why its new files couldn’t be kept
 */
function reviewFiles(apps, where, block, existing, given) {
  if (block.type !== 'review') return NO_FILES;
  // A draft that isn’t Markdown names no files, so it lists none as skipped.
  const skips = skipsOf(existing, block.format === 'markdown' ? given.skipped : []);
  if (block.format === 'app') {
    const appCode = appCodeOf(apps, block.appId);
    // One shown before #2214 has no code recorded, so its first update asks again, as every update did then.
    return { files: { appCode }, newFiles: appCode !== existing.appCode, skips };
  }
  // One step with the write below: the copies are in place as the item names them, and taken back if it doesn’t (unstage).
  const refused = given.files ? notPlaced(apps.store, where, existing.id, given) : null;
  if (given.files) tidySoon(apps.store, where, existing.id);
  const files = revisedFiles(existing, given.files);
  const newFiles = !sameFiles(files.files, existing.files ?? []);
  // A lost copy put back, or a record that says more than it did, isn’t a file the person hasn’t seen.
  const again = !newFiles && (given.staged?.length || JSON.stringify(files.files) !== JSON.stringify(existing.files ?? []));
  return { files: { ...files, ...skips }, skips: { ...skips, ...(again ? { files: files.files } : {}) }, newFiles, refused };
}

/** Why a review, as its update leaves it, can’t be written: the catalog’s reasons. @param {any} apps @param {any} block */
function keptErrors(apps, block) {
  const v = validateBlock(block, { imageOrigins: apps.config.imageOrigins });
  return v.ok ? [] : v.errors;
}

// What a block holds that the person never sees: changing it alone doesn’t ask again (#286).
const UNSEEN = new Set(['fallback', 'version']);
/**
 * What makes a review’s next revision (#2214, designs/review-experience.md, “Revisions don’t move the person”): its
 * content, or for an app review the app it reviews. Its files count too, and a new code of an app review’s app, read
 * apart (reviewFiles). Anything else (its threads, a reply, a resolve, a reopen or the agent’s own new thread, its
 * title, format, language or filename) is written in place, in every state of the review: only a revision clears a
 * verdict or opens a closed one, so one sent back unchanged asks no one (the owner, 12 December 2026: “Yes, only
 * changes”; #286 asked again). An app review shown before #2214 has no code recorded, so its first update records it as
 * a revision.
 */
const REVISES = new Set(['content', 'appId']);

/**
 * Whether an update asks nothing new, so it’s written in place: on a review, it changes nothing in REVISES; on any
 * other block, only what the person never sees (UNSEEN). One decision, for an answered block and a waiting one.
 * @param {any} block  the update @param {any} was  the block as it is
 */
function inPlace(block, was) {
  const differ = changedKeys(block, was).filter((k) => k !== 'outcome');
  return block.type === 'review' ? !differ.some((k) => REVISES.has(k)) : differ.every((k) => UNSEEN.has(k));
}

/**
 * An update that asks nothing new (inPlace), written in place: the tool’s reply, or null when it asks again. A review is
 * one path in every state (keptReview). Another block has two: one still waiting, and one answered.
 * @param {any} apps @param {{ where: string, se: () => any, turn: any }} at @param {any} existing @param {any} block  the update, checked
 * @param {{ now: number, reviews: Record<string, any>, skips: Record<string, any>, required?: any[] }} given
 */
function keptAsItIs(apps, at, existing, block, given) {
  if (!inPlace(block, existing.block)) return null;
  if (block.type === 'review') return keptReview(apps, at, existing, block, given);
  if (existing.answered) return keptAnswered(apps, at, existing, block, given);
  return ASKING.has(block.type) ? keptWaiting(apps, at, existing, block, given) : null;
}

/**
 * #593: an update to a block that asks and still waits, which changes only what the person never sees, is written in
 * place. A new revision would refuse their answer as stale and mark “Changes since you looked” over an empty diff. A
 * withdrawn or dismissed one counts as answered.
 * @param {any} apps @param {{ where: string }} at @param {any} existing @param {any} block @param {{ now: number }} given
 */
function keptWaiting(apps, { where }, existing, block, { now }) {
  const differ = changedKeys(block, existing.block);
  if (!differ.length) return { ok: true, message: `Nothing in ${block.id} changed, so it still waits on the person as it was.` };
  apps.threads.patchItem(where, existing.id, { block, updatedAt: now });
  return { ok: true, message: `Updated the ${differ.join(', ')} of ${block.id}; it still waits on the person as it was, since nothing they’d answer changed.` };
}

/**
 * An update to an answered block that changes only what the person never sees, written in place so it stays answered,
 * with its outcome (#286, #901). Returns the tool’s reply, or null when the update asks again: one identical to the
 * block, or to a closed one.
 * @param {any} apps @param {{ where: string }} at @param {any} existing @param {any} sent  the update, checked @param {{ now: number }} given
 */
function keptAnswered(apps, { where }, existing, sent, { now }) {
  const block = { ...sent, outcome: existing.block.outcome };
  // Read before the write, which patches the item in place.
  const wrote = changedKeys(block, existing.block);
  if (!wrote.length || existing.closed) return null;
  apps.threads.patchItem(where, existing.id, { block, updatedAt: now });
  return {
    ok: true,
    message: `Updated the ${wrote.join(', ')} of ${sent.id}; it stays answered, since nothing the person would answer changed. To ask again, change what it asks.`,
  };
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

/** What a block’s stub calls it once it moved (#92): its title, or the start of what it asks. @param {any} b */
export const blockTitle = (b) => clip(String(b.title ?? b.statement ?? b.prompt ?? b.fallback ?? b.id).replace(/\s+/g, ' '), 80);

/** Why an outcome was refused on a block nobody has answered yet (#94). @param {string} id @param {string} what */
export const OUTCOME_LATER = (id, what) =>
  `${what} outcome reports the result of the person’s answer, and ${id} hasn’t been answered yet. Send the block without outcome, and set outcome with update_block once they’ve answered.`;
