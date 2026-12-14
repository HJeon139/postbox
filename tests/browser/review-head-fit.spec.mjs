// A review’s header holds its controls in one place whatever the fonts (#2221, designs/review-state.md, “The page”): the
// views, the revision menu, Dismiss and full screen are one unit, on the title’s row or whole on the next, so they share a
// row whenever the header is wide enough for them, and the last ones stay at the edge. Fonts differ by machine: on one with wider ones, full screen
// fell to a row of its own at 1280 px, and Dismiss moved with the revision menu’s words.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-head-fit');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const TEXT = '# The plan\n\nWe index the log first.';
/** The header’s buttons, each by what it says, with where it is: from the left edge, and the middle of its row. @param {import('@playwright/test').Locator} block */
const controls = (block) =>
  block.locator('.block-head').evaluate((head) => {
    const { top, right } = head.getBoundingClientRect();
    const at = [...head.querySelectorAll('button')].map((b) => {
      const box = b.getBoundingClientRect();
      return { x: Math.round(box.x * 10) / 10, row: Math.round(box.y + box.height / 2 - top), end: Math.round(right - box.right) };
    });
    return at;
  });

/**
 * Whether the header’s controls can share a row: their own widths, the views as one, and the gaps between them, against
 * the header’s inner width. Wide enough fonts leave them no room in a narrow one. @param {import('@playwright/test').Locator} block
 */
const roomFor = (block) =>
  block.locator('.block-head').evaluate((head) => {
    const units = [...new Set([...head.querySelectorAll('button')].map((b) => b.closest('.seg') ?? b))];
    const { paddingLeft, paddingRight, columnGap } = getComputedStyle(head);
    const inner = head.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
    const need = units.reduce((sum, u) => sum + u.getBoundingClientRect().width, (units.length - 1) * parseFloat(columnGap));
    return { fits: need <= inner, says: `they need ${need.toFixed(1)} of ${inner} px` };
  });

/** The furthest a control moved, in px: half of one is the rounding of its words. @param {any[]} was @param {any[]} now */
const moved = (was, now) => Math.max(...was.map((c, i) => Math.max(Math.abs(c.x - now[i].x), Math.abs(c.row - now[i].row))), Math.abs(was.length - now.length));

for (const [wider, em] of /** @type {[string, number][]} */ ([
  ['this computer’s', 0],
  ['10% wider', 0.055],
  ['20% wider', 0.11],
]))
  test(`with fonts ${wider}, the header’s controls share a row if it has the room, and none moves between states or revisions`, async ({ page }) => {
    test.slow(); // each of four states, at eight sizes
    const r = await room.open(page, `Fits ${wider}`, { content: TEXT, required: ['critic', 'you'] });
    const { rt, origin } = room.app;
    const other = arrange.post(rt, r.thread.id, { kind: 'user', text: 'Beside it, a thread.' });
    const { threadId } = rt.startTopic(r.thread.id, other.id);
    await r.reviseTo(`${TEXT}\nMore.`, TEXT);
    await synced(page, room.app);
    const label = r.block.getByRole('radio', { name: 'Preview' });
    const plain = (await label.evaluate((b) => b.scrollWidth)) - 22;
    await page.addStyleTag({ content: `.rv-box > .block-head * { letter-spacing: ${em}em !important; }` });
    await settled(page);
    const ratio = ((await label.evaluate((b) => b.scrollWidth)) - 22) / plain;
    expect(ratio, 'the words are as wide as the test says').toBeGreaterThanOrEqual(1 + em * 1.4);

    /** @type {Map<string, any>} */
    const first = new Map();
    const held = async (/** @type {string} */ what) => {
      for (const side of ['', `/side/${threadId}`]) {
        await page.goto(`${origin}/#/t/${r.thread.id}${side}`);
        await expect(page.locator('.sidepanel')).toHaveCount(side ? 1 : 0);
        for (const width of [1120, 1280, 1440, 1720]) {
          await page.setViewportSize({ width, height: 900 });
          await settled(page);
          const where = `${width} px${side ? ' beside a panel' : ''}`;
          const now = await controls(r.block);
          const { fits, says } = await roomFor(r.block);
          const rows = new Set(now.map((c) => c.row)).size;
          expect.soft(rows === 1, `${what}, ${where}: ${rows} row(s) of controls, and ${says}`).toBe(fits);
          expect.soft(now.at(-1)?.end, `${what}, ${where}: full screen is at the edge`).toBe(12);
          if (!first.has(where)) first.set(where, now);
          expect.soft(moved(first.get(where), now), `${what}, ${where}: how far each control moved`).toBeLessThan(0.5);
        }
      }
    };
    await held('in review');
    const verdict = async (/** @type {string} */ v, /** @type {any[]} */ comments = []) =>
      expect((await r.tools('critic').review_block({ blockId: r.blockId, verdict: v, comments })).ok).toBe(true);
    await verdict('request_changes', [{ line: 3, text: 'Why first?' }]);
    await expect(r.block.locator('.rv-state')).toHaveText('Rejected');
    await held('rejected');
    await verdict('approve');
    await expect(r.block.locator('.rv-waits-you')).toBeVisible();
    await held('waiting on you');
    await r.block.locator('.rv-revision').click();
    await page.getByRole('menuitem', { name: /^Revision 1\b/ }).click();
    await expect(r.block.getByRole('button', { name: 'Back to revision 2' })).toBeVisible();
    await held('an older revision');
  });
