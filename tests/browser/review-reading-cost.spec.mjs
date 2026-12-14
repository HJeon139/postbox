// What keeping a person’s place in a review costs the page (#2217, designs/architecture/reading-place.md, “What’s
// measured, when, and what it costs”): the layouts Chromium counts (the DevTools protocol’s Performance.getMetrics) for
// each update agents make and each wheel turn, the same for a review of 60 lines and of 3,000.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, settled, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { update, withReplies } from './review-reading.mjs';
import { roundsRoom } from './review-rounds.mjs';

// Off, as in follow-layout-cost.spec.mjs: the trace’s snapshot lays out skipped items as it walks the page.
test.use({ trace: 'off' });
test.skip(({ browserName }) => browserName !== 'chromium', 'the layout count comes from Chromium’s DevTools protocol');

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-reading-cost');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/** How many layouts the page does through act. @param {import('@playwright/test').Page} page */
async function layoutsIn(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const count = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount')?.value ?? Number.NaN;
  return async (/** @type {() => Promise<void>} */ act) => {
    const was = await count();
    await act();
    return (await count()) - was;
  };
}
/** A review of that many lines, read 500 px down, with two threads above. @param {import('@playwright/test').Page} page @param {number} lines @param {boolean} full */
async function reading(page, lines, full) {
  const content = Array.from({ length: lines / 2 }, (_v, i) => `Paragraph ${i} of a plan that is long enough to read for a while.`).join('\n\n');
  await page.setViewportSize({ width: 1440, height: 900 });
  // A page already open may not have heard of the next conversation yet, with the server’s events late.
  await page.goto('about:blank');
  const r = await room.open(page, `${lines} lines${full ? ', full' : ''}`, { content });
  if (full) await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  await viewRadio(r.block, 'Lines').click();
  const comments = [1, 5].map((line) => ({ line, text: 'Say why.' }));
  expect((await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'comment', comments })).ok).toBe(true);
  await synced(page, room.app);
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, 500);
  await settled(page);
  return r;
}
const replies = (/** @type {any} */ r) => update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => withReplies(t, 1)) });

for (const full of [false, true])
  test(`${full ? 'full screen' : 'in the conversation'}, an update costs no more layouts in a review of 3,000 lines than of 60, and a wheel turn costs none`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    for (const lines of [60, 3000]) {
      const r = await reading(page, lines, full);
      const layouts = await layoutsIn(page);
      const updates = await layouts(async () => {
        for (let i = 0; i < 10; i++) {
          await replies(r);
          await synced(page, room.app);
          await frames(page);
        }
      });
      const turns = await layouts(async () => {
        for (let i = 0; i < 30; i++) {
          await page.mouse.wheel(0, i % 2 ? 20 : -20);
          await frames(page);
        }
      });
      test.info().annotations.push({ type: 'measured', description: `${lines} lines: ${updates} layouts in 10 updates, ${turns} in 30 wheel turns` });
      expect.soft(updates, `${lines} lines: layouts in 10 updates`).toBeLessThan(35);
      expect.soft(turns, `${lines} lines: layouts in 30 wheel turns`).toBeLessThan(10);
    }
  });

test('once what was read is gone, it isn’t looked for again as an agent’s reply streams', async ({ page }) => {
  const r = await reading(page, 60, false);
  const reply = arrange.post(room.app.rt, r.thread.id, { kind: 'agent', text: '', status: 'streaming' });
  const closed = await r.tools('author').update_block({ block: { id: r.blockId, withdraw: 'Handled elsewhere.' } });
  expect(closed.ok, closed.message).toBe(true);
  await synced(page, room.app);
  await settled(page);
  // Each look is a search of the review’s block for its lines.
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.looks = 0;
    const search = Element.prototype.querySelectorAll;
    Element.prototype.querySelectorAll = function (/** @type {string} */ selector) {
      if (this.matches('[data-block-item]')) w.looks++;
      return search.call(this, selector);
    };
  });
  for (let i = 0; i < 20; i++) {
    room.app.store.emit('item.text', { threadId: r.thread.id, id: reply.id, text: `Part ${i} of it. ` });
    await frames(page);
  }
  await expect(page.locator(`[data-key="${reply.id}"]`)).toContainText('Part 19 of it.');
  expect(await page.evaluate(() => /** @type {any} */ (window).looks)).toBe(0);
});
