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
 * Holds the page’s check of an app before it reports. asked: the check has finished and its report is held. report()
 * lets it report, and waits until the page has heard its result.
 */
async function holdCheck(page, id) {
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => (release = () => r(undefined)));
  await page.route(`**/api/apps/${id}/check`, async (route) => {
    await held;
    await route.continue();
  });
  const asked = page.waitForRequest(`**/api/apps/${id}/check`);
  const report = async () => {
    release();
    await expect.poll(() => app.store.state.apps[id].check.status, { message: 'the check’s result' }).toBe('passed');
    await synced(page, app);
    await frames(page);
  };
  return { asked, report };
}

/** A new conversation, and its agent’s tools. */
function room(title) {
  const { rt, store } = app;
  const t = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title, personaIds: [arrange.persona(rt, 'researcher').id] });
  return { t, tools: rt.toolsFor(arrange.agentIn(rt, t.id).id) };
}

const showApp = (tools, id) => tools.show_app({ id, title: 'Preview', code: CODE, fallback: 'The two entries, formatted.' });
const locators = (page) => ({ frame: page.locator('.app-iframe'), monday: page.getByRole('button', { name: 'Monday' }) });

/**
 * Opens a new conversation with an app and a choice under it, with the page’s check of the app held before it reports.
 * report() lets the check report, and waits until the page has heard its result.
 */
async function openHeld(page, title) {
  const { t, tools } = room(title);
  const id = `preview-${t.id}`;
  showApp(tools, id);
  tools.show_block({ block: CHOICE });
  const { asked, report } = await holdCheck(page, id);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.getByText('Checking the app before showing it…'), 'the placeholder').toBeVisible();
  await asked;
  return { report, ...locators(page) };
}

/**
 * Opens a conversation whose app has passed its check, with a choice under it, while another conversation’s app is
 * checked and its report held: the app waits for that check before its frame comes (mountAfterChecks, apps.mjs).
 * report() lets the other check report; another() starts a third app’s check, and gives its holdCheck().
 */
async function openBehind(page, title) {
  const shown = room(title);
  const elsewhere = room(`${title}, elsewhere`);
  await page.goto(`${app.origin}/#/t/${elsewhere.t.id}`);
  await synced(page, app);
  const id = `shown-${shown.t.id}`;
  showApp(shown.tools, id);
  shown.tools.show_block({ block: CHOICE });
  await expect.poll(() => app.store.state.apps[id].check.status, { message: 'the app passes its check', timeout: 15_000 }).toBe('passed');
  const another = async (/** @type {string} */ name) => {
    const other = await holdCheck(page, `${name}-${shown.t.id}`);
    showApp(elsewhere.tools, `${name}-${shown.t.id}`);
    await expect(page.locator('iframe.check-frame').first(), 'its check runs').toBeAttached();
    return other;
  };
  const { asked, report } = await another('other');
  await asked;
  await page.evaluate((hash) => (location.hash = hash), `#/t/${shown.t.id}`);
  await synced(page, app);
  await expect(page.getByText('Waiting for another app’s check to finish…'), 'the placeholder').toBeVisible();
  return { report, another, ...locators(page) };
}

/** Puts the pointer down on a control, and gives where it was. @param {import('@playwright/test').Locator} control */
async function pressOn(page, control) {
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await control.boundingBox());
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  return box;
}

const WIDTHS = [
  { width: 1280, height: 900, phone: false },
  { width: 375, height: 812, phone: true },
];

for (const { width, height, phone } of WIDTHS)
  test.describe(`${width} px`, () => {
    test.use(phone ? { viewport: { width, height }, ...PHONE } : { viewport: { width, height } });

    test(`${width} px: a press below an app that’s down as its check’s result lands still clicks, and the frame comes after it`, async ({ page }) => {
      const { report, frame, monday } = await openHeld(page, 'Press');
      const box = await pressOn(page, monday);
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

// #2728: a frame that waited for another app’s check waits the same way, and so does a press by Space.
for (const { width, height, phone } of WIDTHS)
  test.describe(`${width} px, held mounts`, () => {
    test.use(phone ? { viewport: { width, height }, ...PHONE } : { viewport: { width, height } });

    test(`${width} px: a press by Space on a button below an app, down as its check’s result lands, still clicks`, async ({ page }) => {
      const { report, frame, monday } = await openHeld(page, 'Space');
      await monday.focus();
      const box = await monday.boundingBox();
      await page.keyboard.down(' ');
      await report();
      expect(await monday.boundingBox(), 'the button stayed where it was').toEqual(box);
      await expect(frame, 'no frame while Space is down').toHaveCount(0);
      await page.keyboard.up(' ');
      await expect(monday, 'the click landed').toHaveAttribute('aria-pressed', 'true');
      await expect(frame, 'the frame, once Space was let go').toHaveAttribute('data-sized', '1');
    });

    test(`${width} px: an app that waited for another app’s check comes after a press that’s down as that check ends`, async ({ page }) => {
      const { report, frame, monday } = await openBehind(page, 'Behind');
      const box = await pressOn(page, monday);
      await report();
      expect(await monday.boundingBox(), 'the button stayed under the pointer').toEqual(box);
      await expect(frame, 'no frame while the press is down').toHaveCount(0);
      await page.mouse.up();
      await expect(monday, 'the click landed').toHaveAttribute('aria-pressed', 'true');
      await expect(frame, 'the frame, once the press ended').toHaveAttribute('data-sized', '1');
    });

    test(`${width} px: an app held by a press waits again for a check that starts during the press`, async ({ page }) => {
      const { report, another, frame, monday } = await openBehind(page, 'Behind again');
      await pressOn(page, monday);
      await report();
      const third = await another('third');
      await page.mouse.up();
      await expect(monday, 'the click landed').toHaveAttribute('aria-pressed', 'true');
      await third.asked;
      await frames(page);
      await expect(frame, 'no frame while the third app’s check runs').toHaveCount(0);
      await third.report();
      await expect(frame, 'the frame, once that check ended').toHaveAttribute('data-sized', '1');
    });
  });
