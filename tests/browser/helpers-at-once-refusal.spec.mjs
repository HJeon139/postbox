// The refusal under Backends’ “Temporary agents at work at once” (#2766): it’s announced as it appears.

import { expect, test } from '@playwright/test';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('helpers-at-once-refusal');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const LABEL = 'Temporary agents at work at once';
const REFUSAL = 'Temporary agents at work at once is a whole number, 1 to 64. Nothing was saved.';

/**
 * Opens Backends with 6 saved, types 0 and leaves the field, and returns the sheet and the field once 0 is refused.
 * @param {import('@playwright/test').Page} page
 */
async function refused(page) {
  app.store.emit('settings', { helpersAtOnce: 6, theme: 'system' });
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('connect')));
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const here = settings.getByRole('spinbutton', { name: LABEL });
  allowPageError(page, /status of 422/);
  await here.fill('0');
  await here.press('Tab');
  await expect(here, '0 is refused').toHaveAccessibleErrorMessage(REFUSAL);
  return { settings, here };
}

test('#2766 a refused number is announced as it appears', async ({ page }) => {
  const { settings } = await refused(page);
  await expect(settings.getByRole('alert'), 'the refusal is an alert, read out when it’s filled').toHaveText(REFUSAL);
});
