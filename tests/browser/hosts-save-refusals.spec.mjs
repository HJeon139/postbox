// A host’s save is saved only when its own answer says so (#2794): a stream event that leaves the page holding what it
// sent doesn’t make a failed or refused save “Saved”. Each case holds the save’s answer back.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, frames, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-save-refusals'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const A = 'alpha.example.com';
const LABEL = 'Temporary agents at work at once';
const REFUSAL = { status: 409, json: { error: 'Refused for this test.' } };

/** @typedef {import('@playwright/test').Page} Page */

/** The host’s field for temporary agents, in its editor. @param {Page} page */
const atOnce = (page) => card(page, A).getByRole('spinbutton', { name: LABEL, exact: true });

/** A host with its editor open, the project’s folder field, and what the field for temporary agents held. @param {Page} page */
async function editing(page) {
  const a = freshHost(app, fake, A);
  fake.set(a, { state: 'disconnected' });
  const pid = Object.keys(app.store.state.projects)[0];
  const settings = await openHosts(page, app);
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  return { a, pid, settings, folder: page.locator(`#ho-${a}-pf-${pid}`), stored: await atOnce(page).inputValue() };
}

/** Another page’s change to the host’s field for temporary agents. @param {string} id @param {number} n */
const otherPageSets = (id, n) => {
  const host = app.store.state.hosts[id];
  app.store.emit('host', { ...host, settings: { ...host.settings, helpersAtOnce: n } });
};

test('#2794 a folder-only save whose host PATCH is dropped shows the failure in its editor, and saves no folder', async ({ page }) => {
  allowPageError(page, /ERR_CONNECTION_RESET/);
  const { a, pid, settings, folder } = await editing(page);
  await folder.fill('/srv/folder-only');
  await folder.press('Tab');
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { fail: true });
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await patch.fetched;
  app.rt.addHost({ name: 'beta.example.com' });
  await synced(page, app);
  patch.release();
  await expect(page.locator(`#ho-${a}-form-err`), 'the failure shows in the editor').toContainText('offline');
  await expect.soft(folder, 'which stays open, with the folder typed').toHaveValue('/srv/folder-only');
  await expect.soft(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'and nothing says it was saved').toHaveCount(0);
  expect(app.store.state.projects[pid].hostFolders?.[a], 'the folder isn’t sent after the host’s save failed').toBeUndefined();
});

test('#2794 our refusal shows in the editor though another page set the same value meanwhile', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { a, settings } = await editing(page);
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { refuse: REFUSAL });
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await patch.fetched;
  otherPageSets(a, 12);
  await synced(page, app);
  patch.release();
  await expect(page.locator(`#ho-${a}-form-err`), 'the refusal shows in the editor').toHaveText('Refused for this test.');
  await expect.soft(atOnce(page), 'which stays open').toHaveValue('12');
  await frames(page);
  await expect.soft(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'and nothing says it was saved').toHaveCount(0);
});
