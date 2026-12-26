// A host’s Save answer and each project folder’s are folded into the page (#2766), so the editor opened again before
// their events land shows what was saved.

import { expect, test } from '@playwright/test';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-save-answers'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const NAME = 'build.example.com';
const LABEL = 'Temporary agents at work at once';

/** @typedef {import('@playwright/test').Page} Page */

/** The host or project as the page holds it. @param {Page} page @param {'hosts' | 'projects'} kind @param {string} id */
const onPage = (page, kind, id) => page.evaluate(([kind, id]) => import('/app/js/client.mjs').then((m) => m.S()[kind][id] ?? null), [kind, id]);

/** The host’s field for temporary agents. @param {Page} page */
const atOnce = (page) => card(page, NAME).getByRole('spinbutton', { name: LABEL, exact: true });

/** A host with its editor open, and the stream’s events held as the test asks. @param {Page} page */
async function editing(page) {
  const id = freshHost(app, fake, NAME);
  fake.set(id, { state: 'disconnected' });
  await holdStreamEvents(page);
  const settings = await openHosts(page, app);
  await settings.getByRole('button', { name: `Edit settings for ${NAME}` }).click();
  return { id, settings, pid: Object.keys(app.store.state.projects)[0] };
}

test('#2766 a project folder’s answer is folded in, so the editor opened again before its event shows it', async ({ page }) => {
  const { id, settings, pid } = await editing(page);
  await page.locator(`#ho-${id}-pf-${pid}`).fill('/srv/mine');
  await page.locator(`#ho-${id}-pf-${pid}`).press('Tab');
  await holdEvent(page, 'project');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(atOnce(page), 'the editor closes after Save').toBeHidden();
  expect.soft((await onPage(page, 'projects', pid)).hostFolders?.[id], 'the page holds the saved folder').toBe('/srv/mine');
  await settings.getByRole('button', { name: `Edit settings for ${NAME}` }).click();
  await expect.soft(page.locator(`#ho-${id}-pf-${pid}`), 'and the editor opens with it').toHaveValue('/srv/mine');
  await releaseEvent(page, 'project');
  await synced(page, app);
  await expect(page.locator(`#ho-${id}-pf-${pid}`), 'its late event keeps it').toHaveValue('/srv/mine');
});
