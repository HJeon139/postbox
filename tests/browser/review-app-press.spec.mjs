// #2728: an app in a review is drawn at its whole height (app-height.mjs). As it grows under a press on the review’s
// verdicts, the frame keeps its height until the press ends (after-press.mjs), as a capped frame does, so neither the
// control nor what’s above it moves, and the click lands. With no press, the frame takes the new height at once. In a
// room too short to scroll and in one with more below the review, at 1280 and 375 px.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, PHONE, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('review-app-press');
  arrange.withAdapter(app.rt, { name: 'mock', async deliver() {} });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const CODE = '<main style="padding:12px;color:var(--text)"><h2>Corpus summary</h2><p>Twelve books.</p></main>';

/**
 * Opens a room with an app and a review of it, and, when the room scrolls, a long block after the review. Gives the
 * review’s app frame, its Approve button, and grow(), which adds 300 px to the app and gives the height it reports,
 * once the page has heard it.
 */
async function openReview(page, title, scrolls) {
  const { rt, store } = app;
  const thread = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title, personaIds: [arrange.persona(rt, 'researcher').id] });
  const tools = rt.toolsFor(arrange.agentIn(rt, thread.id).id);
  const id = `press-${thread.id}`;
  tools.show_app({ id, title: 'Corpus summary', code: CODE });
  tools.show_block({ block: { id: `rv-${id}`, type: 'review', version: 1, fallback: 'Review the app', format: 'app', appId: id } });
  if (scrolls) tools.show_block({ block: { id: 'after', type: 'code', version: 1, fallback: 'A long listing.', code: 'line\n'.repeat(120) } });
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  await expect.poll(() => store.state.apps[id].check.status, { message: 'the app passes its check', timeout: 15_000 }).toBe('passed');
  await synced(page, app);
  const item = store.items(thread.id).find((i) => i.kind === 'block' && i.block.id === `rv-${id}`);
  const review = page.locator(`#main [data-key="${item.id}"]`);
  const frame = review.locator('iframe.app-iframe');
  await expect(frame, 'the review draws the app').toHaveAttribute('data-sized', '1');
  await settled(page);
  const approve = review.getByRole('radio', { name: 'Approve' });
  await approve.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await settled(page);
  const grow = async () => {
    // Only this frame’s report: the app’s own copy in the room sends its height too (#2778).
    const heard = frame.evaluate(
      (f) =>
        new Promise((r) =>
          addEventListener('message', (e) => e.source === /** @type {HTMLIFrameElement} */ (f).contentWindow && e.data?.type === 'size' && r(e.data.height)),
        ),
    );
    const inside = /** @type {import('@playwright/test').Frame} */ (await frame.elementHandle().then((f) => f?.contentFrame()));
    await inside.evaluate(() => document.body.append(Object.assign(document.createElement('p'), { textContent: 'One more', style: 'height:300px' })));
    const reported = await heard;
    await frames(page);
    return `${reported}px`;
  };
  return { frame, approve, grow, height: () => frame.evaluate((f) => f.style.height) };
}

for (const { width, height, phone } of [
  { width: 1280, height: 900, phone: false },
  { width: 375, height: 812, phone: true },
])
  test.describe(`${width} px`, () => {
    test.use(phone ? { viewport: { width, height }, ...PHONE } : { viewport: { width, height } });

    for (const scrolls of [false, true])
      test(`${width} px, ${scrolls ? 'a room that scrolls' : 'a room too short to scroll'}: a press on a verdict below an app in a review still clicks as the app grows`, async ({
        page,
      }) => {
        const { frame, approve, grow, height } = await openReview(page, `Press ${scrolls}`, scrolls);
        const before = await height();
        const top = (await frame.boundingBox())?.y;
        const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await approve.boundingBox());
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        const reported = await grow();
        expect(await approve.boundingBox(), 'the button stayed under the pointer').toEqual(box);
        expect((await frame.boundingBox())?.y, 'the app’s top stayed where it was').toBe(top);
        expect(await height(), 'the frame’s height while the press is down').toBe(before);
        await page.mouse.up();
        await expect(approve, 'the click landed').toHaveAttribute('aria-checked', 'true');
        await expect.poll(height, { message: 'the height the app reported, once the press ended and well before HOLD_MS', timeout: 1000 }).toBe(reported);
      });

    test(`${width} px: with no press, an app in a review takes its new height as soon as it reports it`, async ({ page }) => {
      const { grow, height } = await openReview(page, 'No press', false);
      const reported = await grow();
      expect(await height(), 'the height the app reported, in the frame after the report').toBe(reported);
    });
  });
