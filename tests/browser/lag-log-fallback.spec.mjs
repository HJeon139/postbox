// #821: where the browser has no Event Timing, the page’s lag log times each key itself, from its keydown to the second
// frame after it, and marks the record as the fallback’s. Event Timing is hidden from the page here, so Chromium takes
// that path. A key is made slow by holding the main thread in a listener.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('lag-log-fallback');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const lagLog = (page) => page.evaluate(() => import('/app/js/lag-log.mjs').then((m) => m.lagLog.map((r) => ({ ...r }))));
const started = (page) => page.evaluate(() => import('/app/js/lag-log.mjs').then((m) => m.lagLogStarted()));

/** A conversation open in the page, its composer focused and the lag log started. @param {{ eventTiming?: boolean }} [o] */
async function open(page, { eventTiming = false } = {}) {
  if (!eventTiming) await page.addInitScript(() => Object.defineProperty(PerformanceObserver, 'supportedEntryTypes', { get: () => [] }));
  const t = Object.values(app.store.state.threads)[0];
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await page.locator('#composer-input').focus();
  await expect.poll(() => started(page), { message: 'the lag log started' }).toBe(true);
}

/** Presses a key whose handling holds the main thread for `ms`, and waits until the frames that time it have run. */
async function press(page, ms, { hideMeanwhile = false } = {}) {
  await page.evaluate(
    ({ ms, hideMeanwhile }) =>
      document.addEventListener(
        'keydown',
        () => {
          if (hideMeanwhile) document.dispatchEvent(new Event('visibilitychange'));
          const end = performance.now() + ms;
          while (performance.now() < end);
        },
        { once: true, capture: true },
      ),
    { ms, hideMeanwhile },
  );
  await page.keyboard.press('a');
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
}

test('#821 without Event Timing, a key that takes 600 ms is recorded once, as the fallback’s, with its role', async ({ page }) => {
  await open(page);
  await press(page, 600);
  const records = await lagLog(page);
  expect(records).toHaveLength(1);
  const [r] = records;
  expect(r).toMatchObject({ kind: 'interaction', type: 'keydown', role: 'composer', fallback: true });
  expect(r.duration).toBeGreaterThanOrEqual(500);
  expect(Object.keys(r).sort()).toEqual(['at', 'duration', 'fallback', 'kind', 'role', 'type']);
});

test('#821 without Event Timing, a quick key isn’t recorded', async ({ page }) => {
  await open(page);
  await press(page, 0);
  expect(await lagLog(page)).toEqual([]);
});

test('#821 without Event Timing, a slow key in a hidden page isn’t recorded, and one after it shows again is', async ({ page }) => {
  await open(page);
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
  await press(page, 600);
  expect(await lagLog(page)).toEqual([]);
  await page.evaluate(() => Reflect.deleteProperty(document, 'visibilityState'));
  await press(page, 600);
  expect(await lagLog(page)).toHaveLength(1);
});

test('#821 without Event Timing, a key whose page was hidden before its frames ran isn’t recorded', async ({ page }) => {
  await open(page);
  await press(page, 600, { hideMeanwhile: true });
  expect(await lagLog(page)).toEqual([]);
  await press(page, 600);
  expect(await lagLog(page), 'the next key is timed as usual').toHaveLength(1);
});

test('#821 an error in the fallback turns the log off, and the page still takes keys', async ({ page }) => {
  await open(page);
  await page.evaluate(() =>
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => {
        throw new Error('no visibility');
      },
    }),
  );
  // Slow, since only a slow key gets as far as reading whether the page is hidden.
  await press(page, 600);
  expect(await started(page)).toBe(false);
  await page.evaluate(() => Reflect.deleteProperty(document, 'visibilityState'));
  await page.locator('#composer-input').fill('');
  await press(page, 600);
  await expect(page.locator('#composer-input')).toHaveValue('a');
  expect(await lagLog(page)).toEqual([]);
});

test('#821 with Event Timing, the fallback doesn’t run', async ({ page }) => {
  await open(page, { eventTiming: true });
  await press(page, 600);
  await expect.poll(async () => (await lagLog(page)).length, { message: 'Event Timing recorded the key' }).toBeGreaterThan(0);
  for (const r of await lagLog(page)) expect(r).not.toHaveProperty('fallback');
});
