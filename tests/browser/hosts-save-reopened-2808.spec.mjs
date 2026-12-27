// A host’s editor opened again while a save of the host is on its way turns its Save on once the host step is stored
// (#2808, case 5): when the stream brings it, or when its answer does, whichever comes first, so the host’s event
// arriving after the answer, or a project folder’s step that never answers, doesn’t hold that Save until a reload.
// Also what can happen in the same window: the event before the answer, the host step refused, and a second save from
// the editor opened again once its Save is on.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, frames, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-save-reopened-2808'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** @typedef {import('@playwright/test').Page} Page */

const A = 'alpha.example.com';
const LABEL = 'Temporary agents at work at once';

/** The host’s field for temporary agents, in its editor. @param {Page} page */
const atOnce = (page) => card(page, A).getByRole('spinbutton', { name: LABEL, exact: true });

/**
 * A host with its editor open, its temporary agents set to 12 and the first project’s folder there set, not saved yet.
 * With events held, the page holds back the host’s events until the spec lets them go.
 * @param {Page} page @param {{ late?: boolean }} [o]
 */
async function changed(page, { late = false } = {}) {
  if (late) await holdStreamEvents(page);
  const id = freshHost(app, fake, A);
  fake.set(id, { state: 'disconnected' });
  const pid = /** @type {string} */ (Object.keys(app.store.state.projects)[0]);
  const settings = await openHosts(page, app);
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await atOnce(page).fill('12');
  await page.locator(`#ho-${id}-pf-${pid}`).fill(`/srv/reopened-${Date.now()}`);
  await page.locator(`#ho-${id}-pf-${pid}`).press('Tab');
  return { id, pid, settings, save: page.locator(`#ho-${id}-save`) };
}

/** Closes the editor with Cancel and opens it again. @param {any} settings */
async function reopen(settings) {
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
}

test('#2808 the host step answered before its event, the folder step never answering: the editor opened again turns its Save on', async ({ page }) => {
  const { id, settings, save } = await changed(page, { late: true });
  await holdEvent(page, 'host');
  const host = await holdAnswers(page, `**/api/hosts/${id}`, (r) => r.method() === 'PATCH');
  // The folder’s step never reaches the server, and never answers.
  const folder = await holdAnswers(page, '**/api/projects/*/hosts/*/folder', (r) => r.method() === 'PUT', { fail: true });
  await save.click();
  await host.fetched;
  await reopen(settings);
  await expect(save, 'held while the host step is on its way').toHaveAttribute('aria-disabled', 'true');
  host.release();
  await folder.fetched;
  expect(app.store.state.hosts[id].settings.helpersAtOnce, 'the host step is stored').toBe(12);
  await expect.soft(save, 'on once its answer says the host step is stored').not.toHaveAttribute('aria-disabled', 'true');
  await expect.soft(save).toHaveText('Save');
  await releaseEvent(page, 'host');
  await synced(page, app);
  await frames(page);
  await expect(save, 'and once the event comes').not.toHaveAttribute('aria-disabled', 'true');
  await expect(atOnce(page), 'showing what was saved').toHaveValue('12');
});

test('#2808 the host step’s event before its answer, the folder step never answering: the editor opened again turns its Save on', async ({ page }) => {
  const { id, settings, save } = await changed(page);
  const host = await holdAnswers(page, `**/api/hosts/${id}`, (r) => r.method() === 'PATCH');
  await holdAnswers(page, '**/api/projects/*/hosts/*/folder', (r) => r.method() === 'PUT', { fail: true });
  await save.click();
  await host.fetched;
  await reopen(settings);
  await synced(page, app);
  await expect(save, 'on once the stream brings the host step').not.toHaveAttribute('aria-disabled', 'true');
  host.release();
  await frames(page);
  await expect(save, 'and stays on after its answer').not.toHaveAttribute('aria-disabled', 'true');
});

test('#2808 the host step refused, its event never coming: the editor opened again turns its Save on, and says why', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { id, settings, save } = await changed(page, { late: true });
  const host = await holdAnswers(page, `**/api/hosts/${id}`, (r) => r.method() === 'PATCH', {
    refuse: { status: 409, json: { error: 'Refused for this test.' } },
  });
  await save.click();
  await host.fetched;
  await reopen(settings);
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  host.release();
  await expect(page.getByText('Refused for this test.').first(), 'the refusal shows').toBeVisible();
  await expect(save, 'on again').not.toHaveAttribute('aria-disabled', 'true');
  expect(app.store.state.hosts[id].settings.helpersAtOnce, 'nothing stored').not.toBe(12);
});

test('#2808 once on, the editor opened again saves its own change, with the first save’s folder step still on its way', async ({ page }) => {
  const { id, settings, save } = await changed(page, { late: true });
  await holdEvent(page, 'host');
  let patches = 0;
  const host = await holdAnswers(page, `**/api/hosts/${id}`, (r) => r.method() === 'PATCH' && patches++ === 0);
  await holdAnswers(page, '**/api/projects/*/hosts/*/folder', (r) => r.method() === 'PUT', { fail: true });
  await save.click();
  await host.fetched;
  await reopen(settings);
  host.release();
  await expect(save).not.toHaveAttribute('aria-disabled', 'true');
  await atOnce(page).fill('14');
  await atOnce(page).press('Tab');
  await save.click();
  await expect.poll(() => app.store.state.hosts[id].settings.helpersAtOnce, { message: 'the second save is stored' }).toBe(14);
  await releaseEvent(page, 'host');
  await synced(page, app);
  await frames(page);
  expect(app.store.state.hosts[id].settings.helpersAtOnce, 'the later 14 stays').toBe(14);
});
