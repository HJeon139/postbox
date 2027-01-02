// New code of an app under review is the review’s next revision at once (#2221, designs/review-state.md, “Settled on the
// way”, 1), in the same write as the app’s version, so no verdict ever stands on code that has changed. The agents it
// asks start once the turn that changes the app ends: its author often sends several versions in one turn, and each
// reviewer reads the newest once. A closed review stays closed, since nobody asked for it again: its author’s next
// update_block opens it on the new code.

import { appCodeOf } from './apps.mjs';
import { blockTitle } from './block-changes.mjs';
import { asked, revisionOf } from './block-written.mjs';
import { movedPatch } from './review-change.mjs';
import { partOf, revisedPart } from './review-part.mjs';
import { inlineReview } from './review-person.mjs';
import { standsText } from './review-stands.mjs';
import { askedStill } from './review-turns.mjs';
import { workingThreads } from './review-working.mjs';

/** @typedef {Map<string, { threads: any[], review: any }>} Read */

/**
 * Every open review of an app in its conversation, whoever showed it, with the thread each is in. Only that
 * conversation’s threads are looked through, so no other room’s history is read for it.
 * @param {any} apps @param {any} app @returns {{ where: string, found: any }[]}
 */
function reviewsOf({ store, threads }, app) {
  const room = threads.conversationToWrite(app.threadId);
  const here = Object.keys(store.pending.threads()).filter((where) => threads.conversationToWrite(where) === room);
  return here.flatMap((where) =>
    store.pending
      .appReviews(where)
      .filter((/** @type {any} */ it) => it.block.appId === app.id)
      .map((/** @type {any} */ found) => ({ where, found })),
  );
}

/**
 * The open reviews of an app that its new code revises: each in its conversation whose author is still here.
 * @param {any} apps @param {any} app @returns {{ where: string, found: any, author: any }[]}
 */
function revisedOf(apps, app) {
  return reviewsOf(apps, app).flatMap(({ where, found }) => {
    const author = apps.store.pending.session(found.sessionId);
    return author ? [{ where, found, author }] : [];
  });
}

/**
 * Whether an update_app of the caller’s own app would revise a review of it, and so ask its reviewers again: its code
 * is new, and it has a review reviseReviews revises.
 * @param {any} apps @param {string} sessionId @param {{ id: string, code?: string }} args  update_app’s
 */
export function wouldRevise(apps, sessionId, { id, code }) {
  const app = apps.store.pending.app(id);
  if (app?.sessionId !== sessionId || code == null || code === app.versions[app.current - 1].code) return false;
  return revisedOf(apps, app).length > 0;
}

/**
 * The open threads of each of an app’s reviews whose comments are in its journal, and what its item says of them once
 * it’s revised, read before the app changes, so its version and their revisions are one write. Null when there’s none to read: then nothing waits.
 * @param {any} apps @param {any} app @returns {Promise<Read> | null}  by the review’s item
 */
export function threadsOfReviews(apps, app) {
  const moved = () => (app ? reviewsOf(apps, app).filter(({ found }) => found.review) : []);
  if (!moved().length) return null;
  return (async () => {
    for (;;) {
      const read = new Map();
      const sizes = new Map();
      for (const { where, found } of moved()) {
        const threads = await apps.reviews.read(where, found.id, async (/** @type {any} */ { index, item, words, keptSince }) => {
          sizes.set(found.id, index.size);
          const revision = item.revision ?? 1;
          const threads = await workingThreads(index, [], { revision, content: item.block.content, keptSince }, words);
          return { threads, review: await partOf(index, revision + 1, words) };
        });
        read.set(found.id, threads);
      }
      // A comment that came meanwhile, or a review that did, is read too.
      if (moved().every(({ found }) => sizes.get(found.id) === found.review.size)) return read;
    }
  })();
}

/**
 * Revises each open review of an app whose code just changed, and returns what its agent is told of them.
 * @param {any} apps @param {string} appId
 * @param {{ turn: any, threadId: () => string, endSegment: () => void }} at  the turn that changed the app
 * @param {Read | null} read  the threads of those whose comments are in their journals (threadsOfReviews)
 */
export function reviseReviews(apps, appId, { turn, threadId, endSegment }, read) {
  const app = apps.store.pending.app(appId);
  const files = { appCode: appCodeOf(apps, appId) };
  let told = '';
  for (const { where, found, author } of revisedOf(apps, app)) {
    // As update_block reads one: an answer from before its comments were threads becomes threads first (#1143).
    const { threads, review } = read?.get(found.id) ?? { threads: found.review && [], review: found.review && revisedPart(found.review) };
    const existing = threads ? { ...found, block: { ...found.block, threads } } : inlineReview(found);
    const { outcome: _, ...block } = existing.block;
    // Another agent’s review is no block of this turn’s.
    const own = author.id === app.sessionId ? turn : null;
    const patch = revisionOf(apps, where, existing, block, { turn: own, now: Date.now(), files });
    if ('ok' in patch) {
      told += ` ${patch.message}`;
      continue;
    }
    patch.asked = askedStill(apps, found, turn);
    if (where === threadId()) endSegment();
    const open = read?.has(found.id) ? new Set(threads.map((t) => t.id)) : null;
    const save = (/** @type {any} */ given, /** @type {any} */ stub) => {
      const written = threads ? movedPatch(given, existing, found, { review, isOpen: (id) => open?.has(id) ?? true }) : { reviews: existing.reviews, ...given };
      return apps.threads.bringForward(where, found.id, stub, written);
    };
    asked(apps, { where, se: () => author, turn: own, after: turn, save }, existing, patch, { what: 'block', title: blockTitle(block) });
    const it = apps.store.pending.item(where, found.id);
    told += ` Its review ${block.id} is at revision ${it.revision} now. ${standsText(apps.store, it, apps.store.pending.session(app.sessionId)?.handle)}`;
  }
  return told;
}
