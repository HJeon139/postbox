// The many-revision review fixture holds (tests/browser/review-rounds.mjs, designs/review-experience.md, “Tests that
// hold it”): driven to 10 and to 30 revisions, in the conversation and in a topic thread, the review carries every
// reviewer’s threads, the author’s replies and resolves, the deleted and moved paragraphs, the image and the diagram.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { DELETED, draftAt, INSERTED, lineOf, MOVED, REVIEWERS, roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-rounds');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

test('the draft deletes a paragraph at revision 3, moves one at revision 5, and inserts three above the rest at revision 7', () => {
  expect(lineOf(2, DELETED), 'there at revision 2').toBeGreaterThan(0);
  expect(lineOf(3, DELETED), 'gone at revision 3').toBe(0);
  expect(lineOf(5, MOVED), 'moved at revision 5').toBeGreaterThan(lineOf(4, MOVED) + 40);
  expect(lineOf(6, INSERTED[0]), 'not there at revision 6').toBe(0);
  expect(lineOf(7, INSERTED[2]), 'inserted at revision 7, above paragraph 3').toBeLessThan(lineOf(7, 3));
  expect(lineOf(7, 30), 'which moves the paragraphs below').toBeGreaterThanOrEqual(lineOf(6, 30) + 2 * INSERTED.length);
  expect(draftAt(30).split('\n').length, 'line numbers run to 3 digits').toBeGreaterThan(128);
});

for (const topic of [false, true])
  for (const revisions of [10, 30])
    test(`${topic ? 'in a topic thread' : 'in the conversation'}, the review reaches revision ${revisions} with every round’s threads`, async ({ page }) => {
      test.setTimeout(60_000);
      const r = await room.open(page, `Rounds ${revisions}${topic ? ', topic' : ''}`, { topic, revisions });
      const item = r.itemOf();
      expect(item.block.content).toBe(draftAt(revisions));
      const threads = item.block.threads;
      // Each round before the last: a line comment and, where its paragraph is still there, a quote from each reviewer,
      // all resolved with a reply.
      expect.soft(threads.length, 'a thread for every comment sent').toBe(r.sent());
      expect.soft(r.sent(), 'at least a line comment from each reviewer a round').toBeGreaterThanOrEqual((revisions - 1) * REVIEWERS.length);
      // Each resolved by the author, so addressed until its reviewer settles it (#2216), or outdated once its text went (#2213).
      expect.soft(threads.every((t) => ['addressed', 'outdated', 'resolved'].includes(t.status) && t.comments.at(-1).author === '@author')).toBe(true);
      expect.soft(threads.some((t) => typeof t.quote === 'string')).toBe(true);
      await synced(page, room.app);
      await expect.soft(r.block.locator('img.md-img')).toHaveCount(1);
      // The image is wider than the review, and Preview fits it.
      await viewRadio(r.block, 'Preview').click();
      const img = r.block.locator('.rv-preview img.md-img');
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((i) => /** @type {HTMLImageElement} */ (i).naturalWidth), { message: 'the image loads' }).toBeGreaterThan(0);
      const fit = await img.evaluate((i) => ({
        natural: /** @type {HTMLImageElement} */ (i).naturalWidth,
        over: i.getBoundingClientRect().right - (i.closest('.rv-box')?.getBoundingClientRect().right ?? 0),
      }));
      expect.soft(fit.natural, 'wider than the review').toBeGreaterThan(1280);
      expect.soft(fit.over, 'and drawn within it').toBeLessThanOrEqual(0);
      await expect.soft(r.block.locator('figure.diagram')).not.toHaveCount(0);
      // Addressed, each is in the draft until it’s settled; finished, it’s read on its own revision (review-revisions.spec.mjs).
      const waiting = threads.filter((/** @type {any} */ t) => t.status === 'addressed').length;
      await expect.soft(r.block.locator('.rv-preview .rv-thread')).toHaveCount(waiting);
    });
