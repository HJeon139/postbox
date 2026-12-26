// What #2794 leaves of a Settings tab’s save after #2784 (#2766), item 5: a Rooms save answered in a later visit of the
// tab cleared which room the form is open on, but skipped the repaint, so the form opened again in that visit gave way
// to the list at its next repaint. A late answer changes nothing the person is working on now. This fails until
// #2794’s fixes land, after #2784 merges.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { failOnPageErrors, frames, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('settings-after-2784');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

test('#2794 a room’s save answered in a later visit of Rooms leaves the form open there through its next repaint', async ({ page }) => {
  const projectId = Object.values(app.store.state.projects)[0].id;
  const title = `Room ${Date.now()}`;
  app.rt.createThread({ projectId, title, personaIds: [] });
  const persona = app.rt.createPersona({ handle: `joiner-${Date.now()}` });
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('rooms')));
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('option').filter({ hasText: title }).click();
  await settings.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
  const answer = await holdAnswers(page, '**/api/threads/*', (r) => r.method() === 'PATCH');
  await settings.getByRole('textbox', { name: 'Title' }).fill('Renamed late');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;

  await settings.getByRole('tab', { name: 'Backends' }).click();
  await settings.getByRole('tab', { name: 'Rooms' }).click();
  const form = settings.getByRole('textbox', { name: 'Title' });
  await expect(form, 'coming back to Rooms shows the room’s form').toBeVisible();
  answer.release();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Renamed late' }), 'the answer has been handled').toBeVisible();
  await synced(page, app);
  await frames(page);
  await expect.soft(form, 'the form stays open').toBeVisible();

  // Adding a member repaints the tab.
  await settings.locator('#rm-add').click();
  await page.getByRole('menuitem', { name: `@${persona.handle}` }).click();
  await expect(page.getByRole('status').filter({ hasText: `Added @${persona.handle}` }), 'the member is added').toBeVisible();
  await synced(page, app);
  await frames(page);
  await expect(form, 'and stays open through the repaint that adds the member').toBeVisible();
});
