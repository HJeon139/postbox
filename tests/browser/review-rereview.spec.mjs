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
  expect(
    rereviews.some((x) => x.handle === 'author'),
    'and the author was never asked to re-review',
  ).toBe(false);
});
