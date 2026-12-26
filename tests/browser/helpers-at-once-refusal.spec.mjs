// The refusal under Backends’ “Temporary agents at work at once” (#2766): it’s announced as it appears, and it stays
// until the saved number changes while the field isn’t focused, or a save of the field succeeds.

import { expect, test } from '@playwright/test';
import { heldEventCount, holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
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

test('#2766 a refusal stays through events that leave the saved number as it was, and clears when another page changes it', async ({ page }) => {
  const { settings, here } = await refused(page);
  app.store.emit('settings', { theme: 'dark' });
  await synced(page, app);
  await expect.soft(here, 'a settings event that keeps 6 leaves the refusal').toHaveAccessibleErrorMessage(REFUSAL);
  await expect.soft(here, 'and what was typed').toHaveValue('0');

  await page.evaluate(() => import('/app/js/client.mjs').then((m) => m.load()));
  await synced(page, app);
  await expect.soft(here, 'so does a reload of the page’s state').toHaveAccessibleErrorMessage(REFUSAL);

  app.store.emit('settings', { helpersAtOnce: 16, theme: 'system' });
  await synced(page, app);
  await expect.soft(here, 'another page’s 16 shows').toHaveValue('16');
  await expect.soft(here, 'and the refusal goes').not.toHaveAttribute('aria-invalid', 'true');
  await expect(settings.getByRole('alert'), 'with its text').toBeHidden();
});

test('#2766 a refusal stays while the field has focus, even when another page changes the saved number', async ({ page }) => {
  const { here } = await refused(page);
  await here.focus();
  app.store.emit('settings', { helpersAtOnce: 16 });
  await synced(page, app);
  await expect.soft(here, 'the field keeps what was typed').toHaveValue('0');
  await expect.soft(here, 'and the refusal').toHaveAccessibleErrorMessage(REFUSAL);
  await here.press('Tab');
  await expect(here, 'leaving the field keeps the refusal too').toHaveAccessibleErrorMessage(REFUSAL);
});

test('#2766 a number saved after a refusal clears it, before the stream brings the save', async ({ page }) => {
  await holdStreamEvents(page);
  const { settings, here } = await refused(page);
  await holdEvent(page, 'settings');
  await here.fill('9');
  await here.press('Tab');
  await expect.poll(() => app.store.state.settings.helpersAtOnce, { message: '9 is saved' }).toBe(9);
  await expect.poll(() => heldEventCount(page, 'settings'), { message: 'its event is held back' }).toBe(1);
  await expect.soft(here, 'the answer alone clears the refusal').not.toHaveAttribute('aria-invalid', 'true');
  await expect.soft(settings.getByRole('alert'), 'and its text').toBeHidden();
  await releaseEvent(page, 'settings');
  await synced(page, app);
  await expect(here, 'the event keeps 9').toHaveValue('9');
});
