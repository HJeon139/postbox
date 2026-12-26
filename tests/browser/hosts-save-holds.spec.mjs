// A host’s Save stays off while a save of the host is on its way from that editor (#2766): its own event landing
// first doesn’t turn it on before the answer, and an earlier save’s answer doesn’t turn on the Save of a later one.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { failOnPageErrors, frames, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-save-holds'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const A = 'alpha.example.com';
const LABEL = 'Temporary agents at work at once';

/** @typedef {import('@playwright/test').Page} Page */

/** The host’s field for temporary agents, in its editor. @param {Page} page */
const atOnce = (page) => card(page, A).getByRole('spinbutton', { name: LABEL, exact: true });

/** A host with its editor open. @param {Page} page */
async function editing(page) {
  const a = freshHost(app, fake, A);
  fake.set(a, { state: 'disconnected' });
  const settings = await openHosts(page, app);
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  return { a, settings, save: page.locator(`#ho-${a}-save`) };
}

test('#2766 the editor a host’s save was sent from keeps its Save off after the save’s event, until its answer', async ({ page }) => {
  const { a, settings, save } = await editing(page);
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  const answer = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;
  await synced(page, app);
  await expect
    .poll(() => page.evaluate((id) => import('/app/js/client.mjs').then((m) => m.S().hosts[id].settings.helpersAtOnce), a), {
      message: 'the save’s event is in',
    })
    .toBe(12);
  await frames(page);
  await expect.soft(save, 'its Save stays off').toBeDisabled();
  await expect.soft(save, 'and says so').toHaveText('Saving…');
  answer.release();
  await expect(atOnce(page), 'the answer closes the editor').toBeHidden();
});

test('#2766 an earlier save’s answer doesn’t turn on the Save of a later save of the host on its way', async ({ page }) => {
  const { a, settings, save } = await editing(page);
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  let patches = 0;
  const first = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH' && patches++ === 0);
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await first.fetched;
  await synced(page, app);
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await expect(save, 'the editor opened again may save once the first save’s event is in').toBeEnabled();
  await atOnce(page).fill('14');
  await atOnce(page).press('Tab');
  const second = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH');
  await save.click();
  await second.fetched;
  first.release();
  await expect(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'the first save’s answer has been handled').toHaveCount(1);
  await frames(page);
  await expect.soft(save, 'the later save’s Save stays off').toBeDisabled();
  await expect.soft(atOnce(page), 'in its editor, still open').toHaveValue('14');
  second.release();
  await expect(atOnce(page), 'the later answer closes the editor').toBeHidden();
  expect(app.store.state.hosts[a].settings.helpersAtOnce, 'the later 14 is saved').toBe(14);
});
