// New code of an app under review is the review’s next revision at once (#2221, designs/review-state.md, “Settled on the
// way”, 1), in the same write as the app’s version, so no verdict ever stands on code that has changed. The agents it
// asks start once the turn that changes the app ends: its author often sends several versions in one turn, and each
// reviewer reads the newest once. A closed review stays closed, since nobody asked for it again: its author’s next
// update_block opens it on the new code.

import { appCodeOf } from './apps.mjs';
import { blockTitle } from './block-changes.mjs';
import { asked, revisionOf } from './block-written.mjs';
import { ownedAuthors } from './review-authors.mjs';
import { answerThreads } from './review-person.mjs';
import { standsText } from './review-stands.mjs';
import { askedStill } from './review-turns.mjs';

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
 * Revises each open review of an app whose code just changed, and returns what its agent is told of them.
 * @param {any} apps @param {string} appId
 * @param {{ turn: any, threadId: () => string, endSegment: () => void }} at  the turn that changed the app
 */
export function reviseReviews(apps, appId, { turn, threadId, endSegment }) {
  const app = apps.store.pending.app(appId);
  const files = { appCode: appCodeOf(apps, appId) };
  let told = '';
  for (const { where, found } of reviewsOf(apps, app)) {
    const author = apps.store.pending.session(found.sessionId);
    if (!author) continue;
    // As update_block reads one: an answer from before its comments were threads becomes threads first (#1143).
    const existing = answerThreads(ownedAuthors(found));
    const { outcome: _, ...block } = existing.block;
    // Another agent’s review is no block of this turn’s.
    const own = author.id === app.sessionId ? turn : null;
    const patch = revisionOf(apps, where, existing, block, { turn: own, now: Date.now(), files, reviews: { reviews: existing.reviews } });
    if ('ok' in patch) {
      told += ` ${patch.message}`;
      continue;
    }
    patch.asked = askedStill(apps, found, turn);
    if (where === threadId()) endSegment();
    const by = { se: () => author, turn: own, after: turn };
    asked(apps, by, existing, patch, where, 'bringForward', { what: 'block', title: blockTitle(block) });
    const it = apps.store.pending.item(where, found.id);
    told += ` Its review ${block.id} is at revision ${it.revision} now. ${standsText(apps.store, it, apps.store.pending.session(app.sessionId)?.handle)}`;
  }
  return told;
}
