// The many-revision review fixture holds (tests/browser/review-rounds.mjs, designs/review-experience.md, “Tests that
// hold it”): driven to 10 and to 30 revisions, in the conversation and in a topic thread, the review carries every
// reviewer’s threads, the author’s replies and resolves, the deleted and moved paragraphs, the image and the diagram.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { DELETED, draftAt, lineOf, MOVED, REVIEWERS, roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-rounds');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

test('the draft deletes a paragraph at revision 3 and moves one at revision 5', () => {
  expect(lineOf(2, DELETED), 'there at revision 2').toBeGreaterThan(0);
  expect(lineOf(3, DELETED), 'gone at revision 3').toBe(0);
  expect(lineOf(5, MOVED), 'moved at revision 5').toBeGreaterThan(lineOf(4, MOVED) + 40);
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
      // Each round before the last: a line comment and a quote from each reviewer, all resolved with a reply.
      expect.soft(threads.length, 'six threads a round').toBeGreaterThanOrEqual((revisions - 1) * REVIEWERS.length);
      expect.soft(threads.every((t) => t.status === 'resolved' && t.comments.at(-1).author === '@author')).toBe(true);
      expect.soft(threads.some((t) => typeof t.quote === 'string')).toBe(true);
      await synced(page, room.app);
      await expect.soft(r.block.locator('img.md-img')).toHaveCount(1);
      await expect.soft(r.block.locator('figure.diagram')).not.toHaveCount(0);
      await expect.soft(r.block.locator('.rv-thread')).toHaveCount(threads.length);
    });
