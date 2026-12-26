// A host’s Save answer and each project folder’s are folded into the page (#2766), so the editor opened again before
// their events land shows what was saved, even when an older change to the same host or project is still on its way
// as Save is clicked. The answers carry their events’ numbers, so a page that has heard a later event keeps it; one
// with no number, as an answer held behind a commit has, keeps it by the entry it was sent for.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { heldEventCount, holdEvent, holdStreamEvents, releaseEvent, releaseFirst } from './hold-threads.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';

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

/** Another page’s change to the host, saved before this page’s Save. @param {string} id @param {number} n */
const otherPageSets = (id, n) => {
  const host = app.store.state.hosts[id];
  app.store.emit('host', { ...host, settings: { ...host.settings, helpersAtOnce: n } });
};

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

test('#2766 an older change to the host, still on its way as Save is clicked, doesn’t hide what was saved', async ({ page }) => {
  const { id, settings } = await editing(page);
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  await holdEvent(page, 'host');
  otherPageSets(id, 8);
  await expect.poll(() => heldEventCount(page, 'host'), { message: 'the older change reaches the page, held' }).toBe(1);
  const answer = await holdAnswers(page, '**/api/hosts/*', (r) => r.method() === 'PATCH');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;
  await releaseFirst(page, 'host');
  await expect.poll(async () => (await onPage(page, 'hosts', id)).settings.helpersAtOnce, { message: 'the older 8 lands first' }).toBe(8);
  answer.release();
  await expect(atOnce(page), 'the editor closes after Save').toBeHidden();
  expect.soft((await onPage(page, 'hosts', id)).settings.helpersAtOnce, 'the page holds the saved 12').toBe(12);
  await settings.getByRole('button', { name: `Edit settings for ${NAME}` }).click();
  await expect.soft(atOnce(page), 'and the editor opens with it').toHaveValue('12');
  await releaseEvent(page, 'host');
  await synced(page, app);
  await expect(atOnce(page), 'the save’s own late event keeps it').toHaveValue('12');
});

test('#2766 an older change to the project, still on its way as Save is clicked, doesn’t hide the saved folder', async ({ page }) => {
  const { id, settings, pid } = await editing(page);
  await page.locator(`#ho-${id}-pf-${pid}`).fill('/srv/mine');
  await page.locator(`#ho-${id}-pf-${pid}`).press('Tab');
  await holdEvent(page, 'project');
  const project = app.store.state.projects[pid];
  app.store.emit('project', { ...project, pushUrl: 'https://github.com/owner/older.git' });
  await expect.poll(() => heldEventCount(page, 'project'), { message: 'the older change reaches the page, held' }).toBe(1);
  const answer = await holdAnswers(page, '**/api/projects/*/hosts/*/folder', (r) => r.method() === 'PUT');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;
  await releaseFirst(page, 'project');
  await expect
    .poll(async () => (await onPage(page, 'projects', pid)).pushUrl, { message: 'the older change lands first' })
    .toBe('https://github.com/owner/older.git');
  answer.release();
  await expect(atOnce(page), 'the editor closes after Save').toBeHidden();
  const held = await onPage(page, 'projects', pid);
  expect.soft(held.hostFolders?.[id], 'the page holds the saved folder').toBe('/srv/mine');
  expect.soft(held.pushUrl, 'and the older change with it, as the server has both').toBe('https://github.com/owner/older.git');
  await releaseEvent(page, 'project');
  await synced(page, app);
  app.store.emit('project', { ...app.store.state.projects[pid], pushUrl: project.pushUrl ?? null });
});

test('#2766 the save’s own event, landing before its answer, isn’t undone by the answer', async ({ page }) => {
  const { id, settings } = await editing(page);
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  const answer = await holdAnswers(page, '**/api/hosts/*', (r) => r.method() === 'PATCH');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;
  await synced(page, app);
  otherPageSets(id, 16);
  await synced(page, app);
  answer.release();
  await expect(atOnce(page), 'the editor closes after Save').toBeHidden();
  expect((await onPage(page, 'hosts', id)).settings.helpersAtOnce, 'the page keeps the later 16 it heard').toBe(16);
});

test('#2766 a refused save, with an older change on its way, leaves the page as the stream has it', async ({ page }) => {
  const { id, settings } = await editing(page);
  allowPageError(page, /status of 409/);
  app.rt.addHost({ name: 'taken.example.com' });
  await synced(page, app);
  await settings.getByRole('textbox', { name: 'SSH destination' }).fill('taken.example.com');
  await holdEvent(page, 'host');
  otherPageSets(id, 8);
  await expect.poll(() => heldEventCount(page, 'host'), { message: 'the older change reaches the page, held' }).toBe(1);
  const answer = await holdAnswers(page, '**/api/hosts/*', (r) => r.method() === 'PATCH');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;
  await releaseFirst(page, 'host');
  answer.release();
  await expect(page.locator(`#ho-${id}-form-err`), 'the refusal shows in the editor').toHaveText('taken.example.com is already a host.');
  await expect.soft(atOnce(page), 'which stays open').toBeVisible();
  expect((await onPage(page, 'hosts', id)).settings.helpersAtOnce, 'the page holds the older 8').toBe(8);
});

/**
 * Holds the host’s PATCH answer until release(), and then answers it with no seq, as one held behind a commit is.
 * fetched resolves once the server has handled it.
 * @param {Page} page
 */
async function unnumbered(page) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => {
    release = () => r(undefined);
  });
  /** @type {() => void} */
  let markFetched = () => {};
  const fetched = new Promise((r) => {
    markFetched = () => r(undefined);
  });
  await page.route('**/api/hosts/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const response = await route.fetch();
    const { seq: _seq, ...json } = await response.json();
    markFetched();
    await gate;
    await route.fulfill({ response, json });
  });
  return { release, fetched };
}

test('#2766 an answer with no seq, as one held behind a commit has, keeps a later change the stream brought first', async ({ page }) => {
  const { id, settings } = await editing(page);
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  const answer = await unnumbered(page);
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;
  otherPageSets(id, 16);
  await synced(page, app);
  answer.release();
  await expect(atOnce(page), 'the editor closes after Save').toBeHidden();
  expect((await onPage(page, 'hosts', id)).settings.helpersAtOnce, 'the page keeps the later 16').toBe(16);
});

test('#2766 an answer with no seq goes in while the page still holds the host it was sent for', async ({ page }) => {
  const { id, settings } = await editing(page);
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  await holdEvent(page, 'host');
  const answer = await unnumbered(page);
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;
  answer.release();
  await expect(atOnce(page), 'the editor closes after Save').toBeHidden();
  expect.soft((await onPage(page, 'hosts', id)).settings.helpersAtOnce, 'the page holds the saved 12 before its event').toBe(12);
  await settings.getByRole('button', { name: `Edit settings for ${NAME}` }).click();
  await expect.soft(atOnce(page), 'and the editor opens with it').toHaveValue('12');
  await releaseEvent(page, 'host');
  await synced(page, app);
  await expect(atOnce(page), 'the save’s own late event keeps it').toHaveValue('12');
});
