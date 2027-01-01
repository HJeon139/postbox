// show_block: a block or an app the turn shows (Runtime.toolsFor binds it). An app id the session already holds is a
// new version of it (updateApp, server/apps.mjs); an id that names another session's app gets a fresh one.

import { notShown } from '../shared/block-examples.mjs';
import { ASKING } from '../shared/catalog.mjs';
import { PERSON } from '../shared/review-comments.mjs';
import { validateSent } from '../shared/review-content.mjs';
import { appReceipt } from './app-check-status.mjs';
import { withAppIntent, withIntentNote } from './app-intent.mjs';
import { appCodeOf, registerApp } from './apps.mjs';
import { OUTCOME_LATER } from './block-update.mjs';
import { otherAuthor } from './review-authors.mjs';
import { notPlaced } from './review-copies.mjs';
import { noneOutdated, withoutRecords } from './review-person.mjs';
import { newReviewers, takeRequired } from './review-required.mjs';
import { skipsOf } from './review-skips.mjs';
import { standsText } from './review-stands.mjs';
import { nextTurn } from './review-turns.mjs';
import { newId } from './store.mjs';
import { wokeOf } from './turn-marks.mjs';
import { textDiagramRefusal } from './visual-checks.mjs';

/** @typedef {import('./agent-files.mjs').AppFile} AppFile */

/**
 * @param {import('./app-service.mjs').Apps} apps @param {string} sessionId
 * @param {{ turn: any, se: () => any, threadId: () => string, endSegment: () => void, tools: any }} ctx  the turn's
 *   tools as toolsFor made them, for update_app
 * @param {{ block: any }} args @param {{ files?: any[], staged?: import('./review-copies.mjs').Staged[], skipped?: import('./review-skips.mjs').SkippedFile[], itemId?: string, held?: boolean }} [given]
 *   data files Postbox read for show_app (#54), or a review’s files with the copies made of them (#780) and those it skipped (#2219); held is set once an item takes them (keptIfShown)
 */
export function showBlock(apps, sessionId, { turn, se, threadId, endSegment, tools }, { block }, given = {}) {
  const asSent = refusedAsSent(block, se().handle);
  if (asSent) return { ok: false, message: asSent };
  // An app’s intent is never why it’s refused (#995): trimmed and cut as show_app does.
  const saidIntent = block?.type === 'app' ? block.intent : undefined;
  block = withAppIntent(block);
  const { block: sent, names } = takeRequired(block);
  const v = validateSent(withoutRecords(sent), { imageOrigins: apps.config.imageOrigins });
  const list = v.ok && v.block.type === 'review' ? newReviewers(apps, se(), names, turn) : null;
  if (list && 'message' in list) return { ok: false, message: `${list.message} The block wasn’t shown.`, ...(list.wakes ? { wakes: true } : {}) };
  // An agent’s invalid block is refused outright (#1319): an item would stay as a broken card, and agents retry at
  // once, often under a new id, so each try left another. Only a block this Postbox can’t read but a newer host’s
  // catalog took, of a type or version it doesn’t know, still shows its fallback.
  if (!v.ok && !(turn?.remote && NEWER.has(v.reason))) return { ok: false, message: notShown(v.errors, block) };
  if (v.ok && v.block.type === 'review') v.block = noneOutdated(v.block);
  // App ids are global. Yours already: it’s a new version. Another agent’s: yours gets a fresh id, and
  // theirs (its versions and saved state) is left alone.
  /** @type {string | null} */
  let renamed = null;
  if (v.ok && v.block.type === 'app' && apps.store.pending.app(v.block.id)) {
    const { id, code, permissions, title } = /** @type {any} */ (v.block);
    if (apps.store.pending.app(id).sessionId === sessionId) return tools.update_app({ id, code, permissions, title, intent: saidIntent }, given);
    renamed = newId(String(id).slice(0, 40));
    v.block = { ...v.block, id: renamed };
  }
  // Any other id names one block of this session in this conversation, answered or not, so an answer to it,
  // and an update or outcome by it, always means that block (#125). Showing it again is refused, not turned
  // into an update: an update can reopen a block the person answered.
  const again = v.ok && v.block.type !== 'app' ? shownAgain(apps, sessionId, threadId(), v.block.id) : null;
  if (again) return again;
  // A review’s files (#780), copied and placed before the call reached here, under the id chosen with them (blockFiles).
  const id = given.itemId ?? newId('it');
  const refused = v.ok && v.block.type === 'review' ? notPlaced(apps.store, threadId(), id, given) : null;
  if (refused) return { ok: false, message: `The review wasn’t shown: ${refused}` };
  endSegment();
  const it = addShown(apps, v, { threadId: threadId(), se: se(), turn, shown: { id, ...blockItem(sessionId, se, turn, block, v) }, given, list });
  if (v.ok && v.block.type === 'app') registerApp(apps, sessionId, v.block, it.id, threadId(), given.files ?? []);
  // The app’s first version holds its data files, so keptIfShown keeps their blobs (#1702).
  if (v.ok && v.block.type === 'app' && given.files) given.held = true;
  if (v.ok && v.block.type === 'app') {
    const shown = renamed ? `That app id was taken, so it’s shown as ${renamed}. Use that id to update it.` : `Shown app ${v.block.id}.`;
    return withIntentNote(appReceipt(apps.store.pending.app(v.block.id), shown), saidIntent);
  }
  const stands = list ? ` ${standsText(apps.store, apps.store.pending.item(threadId(), it.id), it.handle)}` : '';
  return v.ok
    ? { ok: true, message: `Shown block ${v.block.id}.${stands}` }
    : { ok: false, message: `This Postbox can’t read that block, so the person sees its fallback text: ${v.errors.join(' ')}` };
}

/**
 * What show_block refuses as the agent sent it, before the catalog checks it, or null. @param {any} block
 * @param {string} handle  the showing agent’s
 */
function refusedAsSent(block, handle) {
  // An outcome reports what came of an answer (#94). On a new block it would show under whatever the person
  // answers, even Cancel, so it’s refused here and only taken by update_block once the block is answered.
  if (block && typeof block === 'object' && Object.hasOwn(block, 'outcome')) return OUTCOME_LATER(String(block.id ?? 'this block'), 'The block wasn’t shown.');
  // A diagram drawn in text, in a code block or a Markdown draft, has no reply after it to send back: refused with
  // how to draw it (designs/architecture/diagram-legibility.md, “Show, don’t tell”).
  const drawn = textDiagramRefusal(block);
  if (drawn) return drawn;
  // A new review’s comments are its agent’s (#1143, #1208): only the person’s answer writes one in their name, and
  // review_block one in another agent’s.
  const other = block?.type === 'review' ? otherAuthor(block, handle) : null;
  return other === null ? null : otherAuthorText(other, handle);
}

/**
 * Adds the block as an item. One that asks is offered as the turn’s need (#1748); a review asks whoever’s turn it is
 * (#2221), and its item holds its files, so keptIfShown keeps them (#828).
 * @param {any} apps @param {any} v  what was sent, as checked
 * @param {{ threadId: string, se: any, turn: any, shown: any, given: any, list: any }} r  shown: the item it makes
 */
function addShown(apps, v, { threadId, se, turn, shown, given, list }) {
  if (!v.ok || v.block.type !== 'review') {
    const it = apps.threads.addItem(threadId, shown);
    if (v.ok && ASKING.has(v.block.type)) apps.bus.emit('block.asking', { se, item: it, threadId });
    return it;
  }
  const review = { ...shown, ...reviewParts(apps, v.block, given, list) };
  const next = nextTurn(apps, threadId, review, turn);
  const it = apps.threads.addItem(threadId, { ...review, ...next.patch });
  if (given.files) given.held = true;
  next.ask(it.id);
  return it;
}

/**
 * What a new review’s item keeps beside its block: its files, with what was skipped (#2219); or, for an app’s, the code of the app it was shown on, since a new one is its next revision (#2214,
 * block-update.mjs); and who must approve it, if it names them, none of them asked yet (#2221).
 * @param {any} apps @param {any} block  validated @param {any} given @param {any} list
 */
function reviewParts(apps, block, given, list) {
  const files = given.files ? { files: given.files, ...(block.format === 'markdown' ? skipsOf(null, given.skipped) : {}) } : {};
  const app = block.format === 'app' ? { appCode: appCodeOf(apps, block.appId) } : {};
  return { ...files, ...app, asked: {}, ...list };
}

/** Why a block a newer host took can still fail here: validateBlock’s reasons for a type or version it doesn’t know. */
const NEWER = new Set(['unknown-type', 'newer-version']);

/** The refusal when this session already showed a block with this id in the thread, or null. */
function shownAgain(apps, sessionId, threadId, id) {
  const shown = apps.store.pending.items(threadId).find((x) => x.kind === 'block' && x.valid && x.sessionId === sessionId && x.block.id === id);
  // An app’s id can’t take a block’s update, so that case only asks for a new id.
  if (shown?.block.type === 'app') return { ok: false, message: `${id} is the id of your app “${shown.block.title ?? id}”. Pick a new id for this block.` };
  if (shown) return { ok: false, message: `Block ${id} is already shown. Use update_block to change it, or pick a new id.` };
  return null;
}

/** The item show_block adds: the valid block, or what was sent with why it was refused, which shows its fallback. */
function blockItem(sessionId, se, turn, block, v) {
  const by = { kind: 'block', sessionId, handle: se().handle, turnId: turn?.id ?? null };
  return v.ok
    ? { ...by, valid: true, block: v.block, answered: false, ...wokeOf(turn) }
    : { ...by, valid: false, raw: block, errors: v.errors, reason: v.reason, fallback: v.fallback };
}

/** Why show_block refused a review with a comment in another name. @param {string} other @param {string} handle */
function otherAuthorText(other, handle) {
  let what = `a comment in another name (author “${other}”)`;
  if (other === PERSON) what = 'a comment in the person’s name (author “you”): only their answer writes one';
  if (!other) what = 'a comment with no author';
  return `A review can’t be shown with ${what}. Its comments are yours, as @${handle}; another agent comments with review_block. The block wasn’t shown.`;
}
