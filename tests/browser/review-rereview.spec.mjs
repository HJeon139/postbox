// #2216: the author’s resolve of a reviewer’s thread makes it addressed, and its revision over the reviewer’s threads asks
// the reviewer to re-review, one Re-review for it; the person is never asked. The bar shows a verdict on an earlier
// revision as stale, and the person can settle any addressed thread.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { openThreads, viewRadio } from './review.mjs';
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
  await r.comment();
  await r.revise();
  await expect.poll(() => rereviews.map((x) => x.handle).sort(), { message: 'one re-review for each reviewer' }).toEqual(['critic', 'perf', 'style']);
  expect(rereviews.every((x) => x.event.revision === 2)).toBe(true);
  const threads = r.itemOf().block.threads;
  expect(threads.every((/** @type {any} */ t) => t.status === 'addressed' || t.outdated)).toBe(true);

  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await openThreads(r.block);
  await expect(r.block.locator('.rv-who'), 'the change cleared its verdict').toHaveText('Youhaven’t reviewed it yet');
  const addressed = r.block.locator('.rv-thread .status-tag', { hasText: /^Addressed$/ });
  await expect(addressed.first()).toBeVisible();
  const before = await addressed.count();
  await r.block
    .getByRole('button', { name: /^Resolve critic’s thread/ })
    .first()
    .click();
  await expect(addressed, 'the person settled one').toHaveCount(before - 1);
  // An addressed thread has both: focus on its Reopen stays there as its agent replies, not on the Resolve before it.
  const reopen = r.block
    .locator('.rv-thread', { has: page.locator('.status-tag', { hasText: /^Addressed$/ }) })
    .first()
    .getByRole('button', { name: /^Reopen / });
  await reopen.focus();
  await r.reply('Anything else?');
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

const TEXT = 'One.\nTwo, to be cut.\nThree.';

test('#2216 the person replies in an outdated thread, from the revision it’s on, and it’s open again in the draft', async ({ page }) => {
  const r = await room.open(page, 'Reply off the draft', { content: TEXT });
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 2, text: 'Why cut it?' }] })).ok).toBe(true);
  await r.reviseTo('One.\nThree.', TEXT);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  const thread = r.block.locator('[data-thread="critic-1"]');
  await expect(thread, 'its text gone, it left the draft').toHaveCount(0);
  await r.block.locator('.rv-revision').click();
  await page.getByRole('menuitem', { name: /^Revision 1/ }).click();
  await expect(thread.locator('.status-tag')).toHaveText('Outdated');
  await openThreads(r.block);
  await expect(thread.getByRole('button', { name: /^(Resolve|Reopen) / }), 'only a reply reopens it').toHaveCount(0);
  await thread.getByRole('button', { name: 'Reply in critic’s thread on line 2 of revision 1' }).click();
  await page.keyboard.type('It mattered to me.');
  await thread.getByRole('button', { name: 'Add draft reply' }).click();
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(thread.locator('.status-tag')).toHaveText(['Open', 'Its text changed']);
  await expect(thread.locator('.rv-old')).toHaveText('Two, to be cut.');
  await expect(thread.getByText('It mattered to me.', { exact: true })).toHaveCount(1);
  expect(r.itemOf().block.threads[0].status).toBe('open');
});

test('#2216 an outdated thread a reviewer’s reply reopened is in the draft, its text changed, for the person to settle', async ({ page }) => {
  const r = await room.open(page, 'Reopened off the draft', { content: TEXT });
  const critic = (/** @type {any} */ c) => r.tools('critic').review_block({ blockId: r.blockId, comments: [c] });
  expect((await critic({ line: 2, text: 'Why cut it?' })).ok).toBe(true);
  await r.reviseTo('One.\nThree.', TEXT);
  expect((await critic({ threadId: 'critic-1', text: 'It mattered.' })).ok).toBe(true);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await openThreads(r.block);
  const thread = r.block.locator('[data-thread="critic-1"]');
  const waiting = r.block.locator('.rv-waiting');
  await expect(thread.locator('.rv-old'), 'with the text it was on').toHaveText('Two, to be cut.');
  await expect(thread.locator('.status-tag')).toHaveText(['Open', 'Its text changed']);
  await expect(waiting).toHaveText('1 open');
  await thread.getByRole('button', { name: /^Resolve / }).focus();
  await page.keyboard.press('Enter');
  await expect(thread.locator('.status-tag').first(), 'it stays where it was pressed').toHaveText('Resolved');
  await expect(waiting).toHaveCount(0);
  await expect(thread.getByRole('button', { name: /^Reopen / }), 'it can be opened again, as any resolved one').toBeFocused();
  // An approval with no comments names its reviewer.
  expect((await r.tools('perf').review_block({ blockId: r.blockId, verdict: 'approve' })).ok).toBe(true);
  await expect(r.block.locator('.rv-who')).toContainText('perfapproved');
  await r.reviseTo('One.\nThree.\nFour.', 'One.\nThree.');
  await synced(page, room.app);
  await expect(thread, 'gone from the draft at the next revision').toHaveCount(0);
  expect(r.itemOf().block.threads[0].status).toBe('resolved');
});
