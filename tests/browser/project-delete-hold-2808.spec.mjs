// Delete project waits with aria-disabled while the delete is on its way (#2808, case 3), as press-once.mjs holds a
// pressed control and the Hosts tab’s confirms do, never `disabled`, so focus stays on it. Its answer closes the
// confirm only while it’s still open: closed with Escape meanwhile, focus stays where the person put it. Also what can
// happen in the same window: refused with the confirm open or closed, and a delete that never answers, pressed again
// past press-once’s 10 s.

import { expect, test } from '@playwright/test';
import { countWrites, writesSent } from './count-writes.mjs';
import { holdAnswers } from './hold-answers.mjs';
import { allowPageError, failOnPageErrors, focusIs, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('project-delete-hold-2808');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 800 } });

/** @typedef {import('@playwright/test').Page} Page */

const REFUSAL = { status: 409, json: { error: 'Refused for this test.' } };

/**
 * A new project, Settings open at Projects with it picked, and its delete confirm open. Gives the confirm, its
 * Delete project, and how many DELETEs of it the page has sent.
 * @param {Page} page @param {string} name
 */
async function confirmOpen(page, name) {
  const id = `pr_${name.toLowerCase().replace(/\W/g, '')}`;
  app.rt.store.emit('project', { id, name, folder: `/tmp/${id}` });
  await countWrites(page);
  const deletes = () => writesSent(page, new RegExp(`^DELETE /api/projects/${id}$`));
  await page.goto(app.origin);
  await synced(page, app);
  await page.locator('header.topbar').getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('tab', { name: 'Projects' }).click();
  await settings.locator('li.project-row', { hasText: name }).click();
  await settings.getByRole('button', { name: `Delete project ${name}…` }).click();
  const confirm = page.getByRole('alertdialog', { name: `Delete the project “${name}”?` });
  await expect(confirm).toBeVisible();
  return { id, settings, confirm, go: confirm.getByRole('button', { name: 'Delete project', exact: true }), deletes };
}

/** Presses Delete project with Enter, its answer held. @param {Page} page @param {any} go @param {object} [o] */
async function press(page, go, o = {}) {
  const step = await holdAnswers(page, '**/api/projects/*', (r) => r.method() === 'DELETE', o);
  await go.focus();
  await page.keyboard.press('Enter');
  await step.fetched;
  return step;
}

for (const refused of [false, true])
  test(`#2808 Delete project waits with aria-disabled and keeps focus, then ${refused ? 'refused' : 'done'}`, async ({ page }) => {
    if (refused) allowPageError(page, /status of 409/);
    const { id, confirm, go, deletes } = await confirmOpen(page, refused ? 'Kept' : 'Gone');
    const step = await press(page, go, refused ? { refuse: REFUSAL } : {});
    await expect.soft(go, 'held with aria-disabled').toHaveAttribute('aria-disabled', 'true');
    expect.soft(await go.evaluate((b) => /** @type {HTMLButtonElement} */ (b).disabled), 'not with disabled').toBe(false);
    await expect.soft(go, 'focus stays on it').toBeFocused();
    await go.click({ force: true });
    expect(await deletes(), 'a second press sends nothing').toBe(1);
    step.release();
    await expect(confirm).toBeHidden();
    if (refused) {
      await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t delete the project' })).toContainText('Refused for this test.');
      expect(app.store.state.projects[id], 'the project stays').toBeTruthy();
    } else {
      await expect(page.locator('#live')).toHaveText('Deleted the project “Gone”');
      expect(app.store.state.projects[id], 'the project goes').toBeUndefined();
    }
  });

for (const refused of [false, true])
  test(`#2808 Delete project: Escape while the delete is on its way, focus moved, then ${refused ? 'refused' : 'done'}: focus stays where the person put it`, async ({
    page,
  }) => {
    if (refused) allowPageError(page, /status of 409/);
    const { settings, confirm, go } = await confirmOpen(page, refused ? 'Escaped kept' : 'Escaped gone');
    const step = await press(page, go, refused ? { refuse: REFUSAL } : {});
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    const tab = settings.getByRole('tab', { name: 'Projects' });
    await tab.focus();
    step.release();
    if (refused) await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t delete the project' })).toBeVisible();
    else await expect(page.locator('#live')).toHaveText('Deleted the project “Escaped gone”');
    await focusIs(page, 'tab: Projects');
  });

test('#2808 Delete project: a delete that never answers stays held past press-once’s 10 s, and a second press sends nothing', async ({ page }) => {
  await page.clock.install();
  const { go, deletes } = await confirmOpen(page, 'Silent');
  await press(page, go);
  await page.clock.fastForward(11_000);
  await expect.soft(go, 'still held').toHaveAttribute('aria-disabled', 'true');
  await expect(go, 'with focus on it').toBeFocused();
  await page.keyboard.press('Enter');
  await go.click({ force: true });
  expect(await deletes(), 'one delete').toBe(1);
});
