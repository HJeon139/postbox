// How an agent’s update to a block is written (update_block, server/block-update.mjs): in place when it asks nothing new,
// or as the next revision, brought to the newest point; and which of the two it is.

import { changedKeys } from '../shared/block-updates.mjs';
import { ASKING, followsConversation } from '../shared/catalog.mjs';
import { appCodeOf } from './apps.mjs';
import { blockTitle } from './block-changes.mjs';
import { stampSteps } from './progress-steps.mjs';
import { notPlaced, tidySoon } from './review-copies.mjs';
import { revisedFiles, sameFiles } from './review-files.mjs';
import { keptReview } from './review-kept.mjs';
import { picturesRevised } from './review-picture-asks.mjs';
import { rereview } from './review-rereview.mjs';
import { notKept, pastWith } from './review-revisions.mjs';
import { skipsOf } from './review-skips.mjs';
import { standsText } from './review-stands.mjs';
import { nextTurn } from './review-turns.mjs';

/**
 * Where an update is written, and for whom. save: writes its patch, and with a stub, brings the block forward.
 * @typedef {{ where: string, se: () => any, turn: any, save: (patch: Record<string, any>, stub?: any) => any }} Writes
 */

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

/** Writes an item as it is. @param {any} apps @param {string} where @param {string} itemId @returns {Writes['save']} */
export const saver = (apps, where, itemId) => (patch, stub) =>
  stub ? apps.threads.bringForward(where, itemId, stub, patch) : apps.threads.patchItem(where, itemId, patch);

/**
 * What an update is, before it’s written: its files, and whether it revises a review, which its threads’ places follow.
 * @param {any} apps @param {any} existing @param {any} block  the update, checked
 * @param {{ given: import('./review-files.mjs').GivenFiles, required?: any[], alone?: boolean }} with_  alone: it changes
 *   only a review’s threads, so it’s never a revision
 */
export function planOf(apps, existing, block, { given, required, alone = false }) {
  const read = alone ? NO_FILES : reviewFiles(apps, block, existing, given);
  return { ...read, given, required, alone, revises: block.type === 'review' && (read.newFiles || !inPlace(block, existing.block)) };
}

/**
 * An update as it’s written: in place when it asks nothing new, or else as the next revision.
 * @param {any} apps @param {any} at  updateBlock’s, with Writes @param {any} existing @param {any} block  the update, checked
 * @param {ReturnType<typeof planOf>} plan
 * @returns {{ ok: boolean, message: string, wrote?: boolean, asksNoOne?: boolean }}  wrote: false when it changed nothing
 */
export function written(apps, { where, se, turn, threadId, endSegment, save }, existing, block, { files, newFiles, skips, given, required, alone }) {
  const now = Date.now();
  const refused = alone || block.type !== 'review' ? null : placeFiles(apps, where, existing.id, given);
  if (refused) return { ok: false, message: `The update wasn’t applied: ${refused}` };
  // One that asks nothing new (inPlace) is written in place: the block stays as it is, waiting, answered or closed.
  const kept = newFiles ? null : keptAsItIs(apps, { where, se, turn, save }, existing, block, { now, skips, required });
  if (kept) {
    if (given.files) given.held = true;
    return kept;
  }
  const patch = revisionOf(apps, where, existing, block, { turn, now, files, required });
  if ('ok' in patch) return /** @type {any} */ (patch);
  // Both ways below write the patch, and with it the images, onto the item (#828).
  if (given.files) given.held = true;
  if (!followsConversation(block)) {
    asked(apps, { where, se, turn, save }, existing, patch);
    return { ok: true, message: `Updated block ${block.id}.` };
  }
  // It asks again, so it comes to the newest point, where the person will look for it (#92). Text the turn writes
  // next goes after it, when it’s in the turn’s own thread.
  if (where === threadId()) endSegment();
  const moved = asked(apps, { where, se, turn, save }, existing, patch, { what: 'block', title: blockTitle(block) });
  return { ok: true, message: askedAgain(apps, where, existing.id, moved) };
}

/**
 * The next revision of a block that asks again, as it’s written, or why its history couldn’t be kept.
 * @param {any} apps @param {string} where @param {any} existing @param {any} block  the update, checked
 * @param {{ turn: any, now: number, files: any, required?: any[] }} given  required: the reviewers it names, for a review that named none
 * @returns {Record<string, any>}
 */
export function revisionOf(apps, where, existing, block, { turn, now, files, required }) {
  /** @type {Record<string, any>} */
  const patch = { block, answered: false, answer: null, closed: null, revision: (existing.revision ?? 1) + 1, updatedAt: now, ...files };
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
 * Writes an update, brought forward with a stub if it has one, and when it asks again for
 * the running turn, offers it as that turn's need from now, as a block the turn just showed is (#1748, card-needs.mjs
 * offerShown): the agent read the answer mid-turn and asks something new. Returns what the write returned.
 * @param {any} apps @param {Writes & { after?: any }} at  after: a turn still changing what’s reviewed, whose end the
 *   agents’ asks wait for @param {any} existing @param {any} patch @param {any} [stub]
 */
export function asked(apps, { where, se, turn, save, after }, existing, patch, stub) {
  // A revision over a reviewer’s threads asks it to re-review (#2216), once the revision is written.
  const again = rereview(apps, se(), { ...existing, required: patch.required ?? existing.required }, patch, where, { after });
  const next = patch.block.type === 'review' ? nextTurn(apps, where, { ...existing, ...patch }, turn, { after }) : null;
  const done = save({ ...patch, ...next?.patch }, stub);
  // A read’s ask of the revision before is retired with the turn it waits for (#2581).
  if (patch.block.type === 'review' && typeof patch.revision === 'number') picturesRevised(apps, existing.id, patch.revision);
  again();
  if (next) next.ask();
  else if (patch.turnId && ASKING.has(patch.block.type)) apps.bus.emit('block.asking', { se: se(), item: { ...existing, ...patch }, threadId: where });
  return done;
}

/** What an update with nothing to read besides its block has. @type {{ files: any, newFiles: boolean, skips: Record<string, any> }} */
const NO_FILES = { files: null, newFiles: false, skips: {} };

/**
 * What a review reads besides its text on an update: its files (#780, #2219), the update’s list or the last revision’s,
 * with what it replaces kept for the diff; or, for an app review, the code of the app it reviews, which the item
 * keeps (appCode, apps.mjs) since a new one is the next revision (#2214). newFiles: whether the person sees something new.
 * skips: what the update changes in the files the review was shown without (#2219), and in its records of the same
 * files, which alone is no revision.
 * Not a review: nothing to keep.
 * @param {any} apps @param {any} block @param {any} existing @param {import('./review-files.mjs').GivenFiles} given
 * @returns {{ files: any, newFiles: boolean, skips: Record<string, any> }}
 */
function reviewFiles(apps, block, existing, given) {
  if (block.type !== 'review') return NO_FILES;
  // A draft that isn’t Markdown names no files, so it lists none as skipped.
  const skips = skipsOf(existing, block.format === 'markdown' ? given.skipped : []);
  if (block.format === 'app') {
    const appCode = appCodeOf(apps, block.appId);
    // One shown before #2214 has no code recorded, so its first update asks again, as every update did then.
    return { files: { appCode }, newFiles: appCode !== existing.appCode, skips };
  }
  const files = revisedFiles(existing, given.files);
  const newFiles = !sameFiles(files.files, existing.files ?? []);
  // A lost copy put back, or a record that says more than it did, isn’t a file the person hasn’t seen.
  const again = !newFiles && (given.staged?.length || JSON.stringify(files.files) !== JSON.stringify(existing.files ?? []));
  return { files: { ...files, ...skips }, skips: { ...skips, ...(again ? { files: files.files } : {}) }, newFiles };
}

/**
 * Puts an update’s new files where the item will name them, in one step with that write: they’re taken back if it
 * doesn’t come (unstage). Why they couldn’t be kept, or null. @param {any} apps @param {string} where @param {string} itemId @param {import('./review-files.mjs').GivenFiles} given
 */
function placeFiles(apps, where, itemId, given) {
  if (!given.files) return null;
  const refused = notPlaced(apps.store, where, itemId, given);
  tidySoon(apps.store, where, itemId);
  return refused;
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
 * @param {any} apps @param {Writes} at @param {any} existing @param {any} block  the update, checked
 * @param {{ now: number, skips: Record<string, any>, required?: any[] }} given
 */
function keptAsItIs(apps, at, existing, block, given) {
  if (!inPlace(block, existing.block)) return null;
  if (block.type === 'review') return keptReview(apps, at, existing, block, given);
  if (existing.answered) return keptAnswered(at, existing, block, given);
  return ASKING.has(block.type) ? keptWaiting(at, existing, block, given) : null;
}

/**
 * #593: an update to a block that asks and still waits, which changes only what the person never sees, is written in
 * place. A new revision would refuse their answer as stale and mark “Changes since you looked” over an empty diff. A
 * withdrawn or dismissed one counts as answered.
 * @param {Writes} at @param {any} existing @param {any} block @param {{ now: number }} given
 */
function keptWaiting({ save }, existing, block, { now }) {
  const differ = changedKeys(block, existing.block);
  if (!differ.length) return { ok: true, message: `Nothing in ${block.id} changed, so it still waits on the person as it was.` };
  save({ block, updatedAt: now });
  return { ok: true, message: `Updated the ${differ.join(', ')} of ${block.id}; it still waits on the person as it was, since nothing they’d answer changed.` };
}

/**
 * An update to an answered block that changes only what the person never sees, written in place so it stays answered,
 * with its outcome (#286, #901). Returns the tool’s reply, or null when the update asks again: one identical to the
 * block, or to a closed one.
 * @param {Writes} at @param {any} existing @param {any} sent  the update, checked @param {{ now: number }} given
 */
function keptAnswered({ save }, existing, sent, { now }) {
  const block = { ...sent, outcome: existing.block.outcome };
  // Read before the write, which patches the item in place.
  const wrote = changedKeys(block, existing.block);
  if (!wrote.length || existing.closed) return null;
  save({ block, updatedAt: now });
  return {
    ok: true,
    message: `Updated the ${wrote.join(', ')} of ${sent.id}; it stays answered, since nothing the person would answer changed. To ask again, change what it asks.`,
  };
}
