// What’s read in a review and what’s beside it, found again only as the same thing (#2217,
// designs/architecture/reading-place.md, “What marks one thing”): a line a revision rewrote isn’t the one beside a thread
// that left, and a paragraph of a comment whose words changed isn’t the one at its place now.

import { expect, test } from '@playwright/test';
import { failOnPageErrors } from './postbox.mjs';
import { drawnNow, finish, openAll, openReading, pointOn, SHARED, staysThrough, toMiddle, update } from './review-reading.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-reading-found');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

for (const [where, view] of SHARED)
  test(`${where}, in ${view}, a thread that leaves as its line is rewritten leaves the paragraph after it where it is, not the new line`, async ({ page }) => {
    const r = await openReading(page, room, `Line rewritten, ${where}`, where, view, { replies: 0 });
    const after = r.block.locator(view === 'Preview' ? '.rv-preview .md > p' : '.rv-line > .tx', { hasText: 'Paragraph 32 ' });
    await toMiddle(r.said(0));
    await expect(after, 'in sight under the thread').toBeInViewport();
    finish(r, (t) => t.id === r.long);
    await drawnNow(page, room);
    await staysThrough(room, after, 'the paragraph after it', () => {
      const was = r.itemOf().block.content;
      update(r, { content: was.replace(/Paragraph 31 .*/, 'A new sentence in its place.'), previous: was });
    });
    await expect(r.said(0), 'the thread left').toHaveCount(0);
  });

// A thread only the review’s author has spoken in is the author’s to rewrite (keepReviewThreads, server/review-comments.mjs).
for (const [where, view] of SHARED)
  test(`${where}, in ${view}, a comment its author rewrites as the person reads its last paragraph keeps its start where it is`, async ({ page }) => {
    const r = await openReading(page, room, `Comment rewritten, ${where}`, where, view, { replies: 0 });
    const says = (/** @type {string[]} */ ...paragraphs) => {
      const others = r.itemOf().block.threads.filter((/** @type {any} */ t) => t.id !== 'own');
      update(r, { threads: [...others, { id: 'own', line: r.line, status: 'open', comments: [{ author: '@author', text: paragraphs.join('\n\n') }] }] });
    };
    const long = 'A long one, with a reason and then another. '.repeat(16);
    says('Short.', long, 'The last one.');
    await drawnNow(page, room);
    await openAll(r.block);
    const comment = r.block.locator('[data-said="own:0"]');
    const last = comment.getByText('The last one.');
    await toMiddle(last);
    await pointOn(last);
    // At the last paragraph’s place there’s the long one now.
    await staysThrough(room, comment, 'the comment', () => says('One more.', 'Short.', long, 'The last one.'));
    await expect(comment).toContainText('One more.');
  });
