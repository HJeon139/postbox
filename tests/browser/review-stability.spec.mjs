// A review keeps the person’s place while agents work on it (designs/review-experience.md, “Revisions don’t move the
// person”), on the many-revision fixture (tests/browser/review-rounds.mjs) at revision 10, in the conversation and in
// a topic thread: a revision, or a burst of reviewers’ comments, leaves the person’s open comment box with its text,
// caret and focus.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { select, viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-stability');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/** Opens a comment box on a paragraph’s own word in Preview, and types in it, with the caret moved back 4. */
async function typing(page, r, word) {
  await viewRadio(r.block, 'Preview').click();
  await select(r.block, word);
  await r.block.locator('.rv-sel').click();
  const box = r.block.getByRole('textbox', { name: `Comment on “${word}”` });
  await expect(box).toBeFocused();
  await page.keyboard.insertText('Half a thought');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  return box;
}
const caret = (box) => box.evaluate((x) => /** @type {HTMLTextAreaElement} */ (x).selectionStart);

for (const topic of [false, true]) {
  const where = topic ? 'in a topic thread' : 'in the conversation';

  test(`${where}, a revision keeps the open comment box with its text, caret and focus, and keys go on into it`, async ({ page }) => {
    const r = await room.open(page, `Box kept${topic ? ', topic' : ''}`, { topic, revisions: 10 });
    const box = await typing(page, r, 'shard49');
    r.round();
    await synced(page, room.app);
    await expect.poll(() => r.itemOf().revision).toBe(11);
    await expect(box, 'the box stays open').toBeVisible();
    await expect.soft(box, 'its text').toHaveValue('Half a thought');
    await expect.soft(box, 'its focus').toBeFocused();
    expect.soft(await caret(box), 'its caret').toBe(10);
    await page.keyboard.type('!');
    await expect.soft(box, 'what’s typed next goes in it').toHaveValue('Half a tho!ught');
  });
}
