// #2216: the author’s resolve of a reviewer’s thread makes it addressed, and its revision over the reviewer’s threads asks
// the reviewer to re-review, one Re-review for it; the person is never asked. The bar shows a verdict on an earlier
// revision as stale, and the person can settle any addressed thread.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
/** Each agent’s re-reviews, as their turns were given them. @type {{ handle: string, event: any }[]} */
const rereviews = [];
test.beforeAll(async () => {
  room = await roundsRoom('review-rereview');
  arrange.withAdapter(room.app.rt, {
    name: 'mock',
    async deliver(/** @type {any} */ s, /** @type {any} */ m) {
      if (m.event?.action === 'rereview') rereviews.push({ handle: s.handle, event: m.event });
    },
  });
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

test('#2216 a revision over the reviewers’ threads asks each to re-review once; addressed threads show, and the person settles one', async ({ page }) => {
  const r = await room.open(page, 'Re-review');
  r.comment();
  r.revise();
  await expect.poll(() => rereviews.map((x) => x.handle).sort(), { message: 'one re-review for each reviewer' }).toEqual(['critic', 'perf', 'style']);
  expect(rereviews.every((x) => x.event.revision === 2)).toBe(true);
  const threads = r.itemOf().block.threads;
  expect(threads.every((/** @type {any} */ t) => t.status === 'addressed' || t.outdated)).toBe(true);

  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await expect(r.block.locator('.rv-reviewers'), 'each verdict is on revision 1, stale').toContainText('(Request changes), on revision 1, stale');
  const addressed = r.block.locator('.rv-thread .status-tag', { hasText: /^Addressed$/ });
  await expect(addressed.first()).toBeVisible();
  const before = await addressed.count();
  await r.block
    .getByRole('button', { name: /^Resolve critic’s thread/ })
    .first()
    .click();
  await expect(addressed, 'the person settled one').toHaveCount(before - 1);
  // The bar counts the addressed ones, and Reopen on one opens it again.
  await expect(r.block.locator('.review-bar')).toContainText(`${before - 1} addressed`);
  // An addressed thread has both: focus on its Reopen stays there as its agent replies, not on the Resolve before it.
  const reopen = r.block
    .locator('.rv-thread', { has: page.locator('.status-tag', { hasText: /^Addressed$/ }) })
    .first()
    .getByRole('button', { name: /^Reopen / });
  await reopen.focus();
  r.reply('Anything else?');
  await synced(page, room.app);
  await expect(r.block.getByText('Anything else?').first()).toBeVisible();
  await expect(reopen).toBeFocused();
  await r.block
    .locator('.rv-thread', { has: page.locator('.status-tag', { hasText: /^Addressed$/ }) })
    .first()
    .getByRole('button', { name: /^Reopen / })
    .click();
  await expect(addressed, 'and reopened one').toHaveCount(before - 2);
  expect(r.itemOf().block.threads.filter((/** @type {any} */ t) => t.status === 'open').length).toBe(1);
  expect(
    rereviews.some((x) => x.handle === 'author'),
    'and the author was never asked to re-review',
  ).toBe(false);
});

test('#2216 the person replies in an outdated thread, from its place in the list, and it’s open again', async ({ page }) => {
  const text = 'One.\nTwo, to be cut.\nThree.';
  const r = await room.open(page, 'Reply off the draft', { content: text });
  expect(r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 2, text: 'Why cut it?' }] }).ok).toBe(true);
  r.reviseTo('One.\nThree.', text);
  await synced(page, room.app);
  const one = r.block.getByRole('group', { name: 'Outdated comments' }).locator('details').first();
  await one.locator('summary').click();
  await expect(one.getByRole('button', { name: /^(Resolve|Reopen) / }), 'only a reply reopens it').toHaveCount(0);
  await one.getByRole('button', { name: 'Reply in critic’s thread on line 2 of revision 1' }).click();
  await page.keyboard.type('It mattered to me.');
  await expect(r.block.getByRole('textbox'), 'in one box, in its thread').toHaveCount(1);
  await expect(one.getByRole('textbox')).toHaveValue('It mattered to me.');
  await one.getByRole('button', { name: 'Add draft reply' }).click();
  await expect(one.locator('.status-tag.draft')).toHaveCount(1);
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(one.locator('.status-tag').first()).toHaveText('Open');
  await expect(one.getByText('It mattered to me.', { exact: true })).toHaveCount(1);
  expect(r.itemOf().block.threads[0].status).toBe('open');
});

test('#2216 an outdated thread a reviewer’s reply reopened stays in the outdated list, open, for the person to settle', async ({ page }) => {
  const text = 'One.\nTwo, to be cut.\nThree.';
  const r = await room.open(page, 'Reopened off the draft', { content: text });
  const critic = (/** @type {any} */ c) => r.tools('critic').review_block({ blockId: r.blockId, comments: [c] });
  expect(critic({ line: 2, text: 'Why cut it?' }).ok).toBe(true);
  r.reviseTo('One.\nThree.', text);
  const { id } = r.itemOf().block.threads[0];
  expect(critic({ threadId: id, text: 'It mattered.' }).ok).toBe(true);
  await synced(page, room.app);
  const one = r.block.getByRole('group', { name: 'Outdated comments' }).locator('details').first();
  await one.locator('summary').click();
  await expect(one.locator('.rv-excerpt'), 'with the text it was on').toContainText('Two, to be cut.');
  await expect(one.locator('.status-tag').first()).toHaveText('Open');
  const bar = r.block.locator('.review-bar');
  await expect(bar, 'the bar counts it by its tag, once').toContainText('0 of 1 resolved');
  await one.getByRole('button', { name: /^Resolve / }).focus();
  await page.keyboard.press('Enter');
  await expect(one.locator('.status-tag').first()).toHaveText('Resolved');
  await expect(bar).toContainText('1 of 1 resolved');
  await expect(one.locator('summary'), 'its controls gone, focus is on its line in the list').toBeFocused();
  // An approval with no comments names its reviewer, and counts none.
  expect(r.tools('perf').review_block({ blockId: r.blockId, verdict: 'approve' }).ok).toBe(true);
  await expect(r.block.locator('.rv-reviewers')).toContainText(' · perf (Approve)');
  await expect(r.block.locator('.rv-reviewers')).not.toContainText('0 comments');
  expect(r.itemOf().block.threads[0].status).toBe('resolved');
});
