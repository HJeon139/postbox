// What an update_block does, and what a host refuses of one, or of a show_block (#1319), before Postbox sees it
// (#854). Postbox (server/block-update.mjs) and a host’s daemon (broker-tools.mjs) and shim (shim-calls.mjs) all read it
// here, so none of them can judge a block differently.

import { notShown, withShape } from './block-examples.mjs';
import { validateSent } from './review-content.mjs';
import { checkedEntries, leftOutText } from './review-entries.mjs';

/** What a block that changes only a review’s threads may hold beside them. */
const SHORT = new Set(['id', 'type', 'version', 'threads']);
/** What a block that changes only a review’s files may hold beside them (#2746). */
const FILES_SHORT = new Set(['id', 'type', 'version', 'files']);

/**
 * What an update_block does, in the order Postbox applies it (#854): withdraws the block, records an outcome on it,
 * changes only a review’s threads (#2217) or only its files (#2746), or replaces it with a whole block, which
 * validateBlock checks. Postbox and a host’s daemon and shim read it alike.
 * @param {unknown} block  the update as the agent sent it, files and all
 * @returns {'withdraw' | 'outcome' | 'threads' | 'files' | 'block'}
 */
export function updateKind(block) {
  if (block === null || typeof block !== 'object') return 'block';
  if (Object.hasOwn(block, 'withdraw')) return 'withdraw';
  if (typeof (/** @type {{ outcome?: unknown }} */ (block).outcome) === 'string') return 'outcome';
  const keys = Object.keys(block);
  if (Object.hasOwn(block, 'threads') && keys.every((k) => SHORT.has(k))) return 'threads';
  return Object.hasOwn(block, 'files') && keys.every((k) => FILES_SHORT.has(k)) ? 'files' : 'block';
}

/**
 * An update without the changes to its review’s threads, which aren’t the catalog’s to check, and those changes, each
 * one’s shape checked (review-entries.mjs). Any other block as it is. @param {any} block  the update as the agent sent it
 */
export function takeEntries(block) {
  if (block?.type !== 'review' && updateKind(block) !== 'threads') return { block, ...checkedEntries(undefined) };
  const { threads, ...rest } = block;
  return { block: rest, ...checkedEntries(threads ?? undefined) };
}

/** Why an update was refused: the catalog’s reasons, with the shape meant, and the way to change threads alone. @param {string[]} errors @param {any} block */
export const updateRefused = (errors, block) =>
  `The update was invalid and wasn’t applied: ${withShape(errors, block)}${block?.threads === undefined ? '' : ' Send the whole block, or to change only its comments, { id, threads } alone.'}`;

/** What the agent is told of threads sent with an outcome or a withdrawal, which changes nothing else. */
export const THREADS_APART = 'Your threads weren’t applied: send them as { id, threads }.';

/**
 * What of an update_block a host can say at once wasn’t applied, though the rest is sent on: its agent reads “sent”
 * before Postbox sees the call. '' when there’s nothing. @param {unknown} block  the update as the agent sent it
 */
export function hostLeftOut(block) {
  const kind = updateKind(block);
  if (kind === 'withdraw' || kind === 'outcome') return /** @type {any} */ (block).threads == null ? '' : THREADS_APART;
  const { wrong } = takeEntries(block);
  return wrong.length ? `${leftOutText(wrong)} The rest was sent.` : '';
}

/**
 * A block as the catalog checks it: a review’s files aren’t the catalog’s, and Postbox takes them off the block before
 * it validates it (blockFiles, server/review-files.mjs). @param {unknown} block
 */
function unfiled(block) {
  if (block === null || typeof block !== 'object') return block;
  const { files: _files, ...rest } = /** @type {Record<string, unknown>} */ (block);
  return rest;
}

/**
 * Why a host refuses an update_block before Postbox sees it, or null to send it on (#854). A host’s shim, in the call,
 * and its daemon both ask this, so they can’t disagree: only a whole block is checked, with the image origin left to
 * Postbox, which has the person’s list. An update of a review’s files alone goes on too, since only Postbox knows the
 * block it names (#2746).
 * @param {unknown} block  the update as the agent sent it, files and all @returns {string | null}
 */
export function hostUpdateRefusal(block) {
  if (updateKind(block) !== 'block') return null;
  const whole = unfiled(block);
  const v = validateSent(takeEntries(whole).block, { origins: 'later' });
  return v.ok ? null : updateRefused(v.errors, whole);
}

/**
 * Why a host refuses a show_block before Postbox sees it, or null to send it on (#1319): the block the laptop would
 * refuse, in its words (server/block-show.mjs), checked against the host’s own catalog, which is the one its agent
 * was offered. An app’s intent is left out, since Postbox trims one rather than refusing it (#995), and an image’s
 * origin is Postbox’s to check. @param {unknown} block  the block as the agent sent it @returns {string | null}
 */
export function hostShowRefusal(block) {
  const whole = unfiled(block);
  const app = whole !== null && typeof whole === 'object' && /** @type {any} */ (whole).type === 'app';
  const v = validateSent(app ? { ...whole, intent: undefined } : whole, { origins: 'later' });
  return v.ok ? null : notShown(v.errors, whole);
}

/**
 * The refusal a host makes of a block call before Postbox sees it, or null: its shim in the call and its daemon both
 * ask this. @param {string} name  the tool @param {unknown} block  the call’s block, files and all
 */
export function hostBlockRefusal(name, block) {
  if (name === 'update_block') return hostUpdateRefusal(block);
  if (name === 'show_block') return hostShowRefusal(block);
  return null;
}

/** The keys whose values differ between two blocks. @param {Record<string, any>} a @param {Record<string, any>} b */
export const changedKeys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
