// What’s read in a review and what’s beside it, found again only as the same thing (#2217,
// designs/architecture/reading-place.md, “What marks one thing”): a line a revision rewrote isn’t the one beside a thread
// that left, and a word of a paragraph isn’t another that a revision put at its place.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors } from './postbox.mjs';
import { drawnNow, finish, openReading, pointOn, SHARED, scrollTo, staysThrough, toMiddle, update, withReplies } from './review-reading.mjs';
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
    await finish(r, (t) => t.id === r.long);
    await drawnNow(page, room);
    await staysThrough(room, after, 'the paragraph after it', async () => {
      const was = r.itemOf().block.content;
      await update(r, { content: was.replace(/Paragraph 31 .*/, 'A new sentence in its place.'), previous: was });
    });
    await expect(r.said(0), 'the thread left').toHaveCount(0);
  });

// Bold words and code are found by their place in the paragraph, and a link by its column, so one put in before it is
// there now.
for (const [kind, mark, end] of [
  ['bold', '**', '**'],
  ['code', '`', '`'],
  ['a link', '[', '](https://example.com)'],
])
  test(`a word in ${kind} read in a long paragraph stays where it is as a revision puts another in before it`, async ({ page }) => {
    const more = 'and then some more of it to read, with a reason for each '.repeat(6);
    const word = (/** @type {string} */ w) => `${mark}${w}${end}`;
    const draft = (/** @type {string} */ start) =>
      [
        ...Array.from({ length: 12 }, (_v, i) => `Before ${i}.`),
        `${start}${['first', 'second', 'third'].map((w) => `${word(w)} ${more}`).join('')}`,
        ...Array.from({ length: 40 }, (_v, i) => `After ${i}.`),
      ].join('\n\n');
    const r = await room.open(page, `A word in ${kind}`, { content: draft('') });
    const third = r.block.getByText('third', { exact: true });
    await toMiddle(third);
    const box = /** @type {{ x: number, y: number }} */ (await third.boundingBox());
    await page.mouse.move(box.x + 4, box.y + 8, { steps: 3 });
    await drawnNow(page, room);
    await staysThrough(room, third, 'the word', () => update(r, { content: draft(`${word('zero')} `), previous: draft('') }));
    await expect(r.block.getByText('zero', { exact: true })).toHaveCount(1);
  });

// The messages after a long review aren’t drawn while only its start is in sight (view-skip.mjs): nothing beside what’s
// read is about to move it.
test('a comment read near the top of a long review, with messages after it, stays where it is as replies come above it', async ({ page }) => {
  const r = await openReading(page, room, 'Read near the top', 'in the conversation', 'Lines', { replies: 0 });
  for (let i = 0; i < 4; i++) arrange.post(room.app.rt, r.where, { kind: 'agent', text: `After it, ${i}. ${'words '.repeat(60)}` });
  await drawnNow(page, room);
  const [above, read] = r.itemOf().block.threads;
  await scrollTo(r.block, 80);
  const comment = r.block.locator(`[data-said="${read.id}:0"]`);
  await expect(comment).toBeInViewport();
  await pointOn(comment);
  await staysThrough(room, comment, 'the comment', () =>
    update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => (t.id === above.id ? withReplies(t, 2) : t)) }),
  );
});
