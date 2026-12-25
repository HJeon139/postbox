// #2705: a room opens with “Checking the app before showing it…” where an agent’s app will be, and the check’s result
// puts the app’s frame in its place, at another height. A press on a control below it that’s down when the result
// lands still clicks: the frame waits for the press to end (after-press.mjs), so nothing moves under the pointer. With
// no press, the frame comes as soon as the result does. A height the app reports while a press is down waits the same
// way. At 1280 and 375 px.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, PHONE, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('app-check-press');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

// Shorter than its frame: the frame comes in at 200 px where the 180 px placeholder was, and the app reports no less
// than its window, so the frame stays at 200 px.
const CODE = '<div style="padding:14px"><p>Yao and Zhao (2023), ReAct</p><p>Shinn and Cassano (2023), Reflexion</p></div>';
const CHOICE = {
  id: 'when',
  type: 'choice',
  version: 1,
  fallback: 'When?',
  multiple: true,
  options: [
    { id: 'mon', label: 'Monday' },
    { id: 'tue', label: 'Tuesday' },
  ],
};

/**
 * Opens a new conversation with an app and a choice under it, with the page’s check of the app held before it reports.
 * report() lets the check report, and waits until the page has heard its result.
 */
async function openHeld(page, title) {
  const { rt, store } = app;
  const t = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title, personaIds: [arrange.persona(rt, 'researcher').id] });
  const tools = rt.toolsFor(arrange.agentIn(rt, t.id).id);
  const id = `preview-${t.id}`;
  tools.show_app({ id, title: 'Preview', code: CODE, fallback: 'The two entries, formatted.' });
  tools.show_block({ block: CHOICE });
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => (release = () => r(undefined)));
  await page.route(`**/api/apps/${id}/check`, async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest(`**/api/apps/${id}/check`);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.getByText('Checking the app before showing it…'), 'the placeholder').toBeVisible();
  await asked;
  const report = async () => {
    release();
    await expect.poll(() => store.state.apps[id].check.status, { message: 'the check’s result' }).toBe('passed');
    await synced(page, app);
    await frames(page);
  };
  return { report, frame: page.locator('.app-iframe'), monday: page.getByRole('button', { name: 'Monday' }) };
}

for (const { width, height, phone } of [
  { width: 1280, height: 900, phone: false },
  { width: 375, height: 812, phone: true },
])
  test.describe(`${width} px`, () => {
    test.use(phone ? { viewport: { width, height }, ...PHONE } : { viewport: { width, height } });

    test(`${width} px: a press below an app that’s down as its check’s result lands still clicks, and the frame comes after it`, async ({ page }) => {
      const { report, frame, monday } = await openHeld(page, 'Press');
      const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await report();
      expect(await monday.boundingBox(), 'the button stayed under the pointer').toEqual(box);
      await expect(frame, 'no frame while the press is down').toHaveCount(0);
      await page.mouse.up();
      await expect(monday, 'the click landed').toHaveAttribute('aria-pressed', 'true');
      await expect(frame, 'the frame, once the press ended').toHaveAttribute('data-sized', '1');
    });

    test(`${width} px: with no press, the frame comes as soon as the check’s result does`, async ({ page }) => {
      const { report, frame } = await openHeld(page, 'No press');
      await report();
      expect(await frame.count(), 'the frame, in the frame the result was heard').toBe(1);
      await expect(frame).toHaveAttribute('data-sized', '1');
    });

    test(`${width} px: a height the app reports while a press is down waits for the press to end`, async ({ page }) => {
      const { report, frame, monday } = await openHeld(page, 'Height');
      await report();
      await expect(frame).toHaveAttribute('data-sized', '1');
      await settled(page);
      const height = await frame.evaluate((f) => f.style.height);
      const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      const heard = page.evaluate(() => new Promise((r) => addEventListener('message', (e) => e.data?.type === 'size' && r(e.data.height))));
      const inside = /** @type {import('@playwright/test').Frame} */ (page.frames().find((f) => f.url().includes('/sandbox/app/')));
      await inside.evaluate(() => document.body.append(Object.assign(document.createElement('p'), { textContent: 'One more', style: 'height:300px' })));
      await heard;
      await frames(page);
      expect(await frame.evaluate((f) => f.style.height), 'the frame’s height while the press is down').toBe(height);
      expect(await monday.boundingBox(), 'the button stayed under the pointer').toEqual(box);
      await page.mouse.up();
      await expect(monday, 'the click landed').toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => frame.evaluate((f) => f.style.height), { message: 'the height, once the press ended' }).not.toBe(height);
    });
  });
