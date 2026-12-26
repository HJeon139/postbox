// A save in Settings undoes no other (#2766): not another page’s change to a field the person didn’t touch, not a
// later save of the same host, and not the person’s own save still on its way when its form is opened again.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, frames, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('settings-saves-kept'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const A = 'alpha.example.com';
const LABEL = 'Temporary agents at work at once';

/** @typedef {import('@playwright/test').Page} Page @typedef {import('@playwright/test').Locator} Locator */

const atOnce = (/** @type {Page} */ page) => card(page, A).getByRole('spinbutton', { name: LABEL, exact: true });
const save = (/** @type {Locator} */ settings) => settings.getByRole('button', { name: 'Save', exact: true });
const tab = (/** @type {Locator} */ settings, /** @type {string} */ name) => settings.getByRole('tab', { name, exact: true }).click();
const said = (/** @type {Page} */ page, /** @type {string} */ text) => page.getByRole('status').filter({ hasText: text });

/** Alpha with its editor open. @param {Page} page */
async function editing(page) {
  const a = freshHost(app, fake, A);
  fake.set(a, { state: 'disconnected' });
  const settings = await openHosts(page, app);
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  return { a, settings };
}

/** Settings opened on a tab. @param {Page} page @param {string} tab @param {string | null} [id] */
async function openOn(page, tab, id = null) {
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate(([tab, id]) => import('/app/js/sheets.mjs').then((m) => m.openSettings(tab ?? undefined, id)), [tab, id]);
  return page.getByRole('dialog', { name: 'Settings' });
}

/** Holds the first such request on its way to the server, until release(). @param {Page} page @param {string} url @param {string} method */
async function holdFirst(page, url, method) {
  const release = Promise.withResolvers();
  const sent = Promise.withResolvers();
  let first = true;
  await page.route(url, async (route) => {
    if (route.request().method() !== method || !first) return route.fallback();
    first = false;
    sent.resolve(undefined);
    await release.promise;
    await route.continue();
  });
  return { release: () => release.resolve(undefined), sent: sent.promise };
}

test('#2766 a host’s Save doesn’t undo a rename or short name another page saved while its editor was open', async ({ page }) => {
  const { a, settings } = await editing(page);
  app.store.emit('host', { ...app.store.state.hosts[a], name: 'renamed.example.com', short: 'zed' });
  await synced(page, app);
  await atOnce(page)
    .or(page.locator(`#ho-${a}-helpersAtOnce`))
    .first()
    .fill('12');
  await save(settings).click();
  await expect.poll(() => app.store.state.hosts[a].settings.helpersAtOnce, { message: 'the 12 is saved' }).toBe(12);
  expect.soft(app.store.state.hosts[a].name, 'the other page’s name stays').toBe('renamed.example.com');
  expect.soft(app.store.state.hosts[a].short, 'and its short name').toBe('zed');
});

test('#2766 a host’s first save doesn’t send its folder over one saved in the editor opened again', async ({ page }) => {
  const { a, settings } = await editing(page);
  const pid = Object.keys(app.store.state.projects)[0];
  const folder = page.locator(`#ho-${a}-pf-${pid}`);
  await atOnce(page).fill('12');
  await folder.fill('/srv/first');
  let patches = 0;
  const first = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH' && patches++ === 0);
  await save(settings).click();
  await first.fetched;
  await synced(page, app);
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await folder.fill('/srv/second');
  await page.locator(`#ho-${a}-save`).click();
  await expect(folder, 'the second save closes the editor').toBeHidden();
  let puts = 0;
  page.on('request', (r) => {
    if (r.url().endsWith('/folder')) puts++;
  });
  const answered = page.waitForResponse((r) => r.request().method() === 'PATCH');
  first.release();
  await answered;
  await frames(page);
  await synced(page, app);
  expect.soft(puts, 'no folder is sent after it').toBe(0);
  expect(app.store.state.projects[pid].hostFolders?.[a], 'the later folder stays').toBe('/srv/second');
});

test('#2766 a later save that’s refused doesn’t stop the first save’s folder', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { a, settings } = await editing(page);
  const pid = Object.keys(app.store.state.projects)[0];
  const folder = page.locator(`#ho-${a}-pf-${pid}`);
  await atOnce(page).fill('12');
  await folder.fill('/srv/first');
  let patches = 0;
  const first = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH' && patches++ === 0);
  await save(settings).click();
  await first.fetched;
  await synced(page, app);
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  const refuse = { status: 409, json: { error: 'Refused for this test.' } };
  const second = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { refuse });
  await page.locator(`#ho-${a}-save`).click();
  second.release();
  await expect(page.locator(`#ho-${a}-form-err`)).toHaveText('Refused for this test.');
  first.release();
  await expect.poll(() => app.store.state.projects[pid].hostFolders?.[a], { message: 'the first save’s folder is saved' }).toBe('/srv/first');
});

test('#2766 a refused duration goes back to the stored one in the editor opened again', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { a, settings } = await editing(page);
  const idle = card(page, A)
    .getByRole('spinbutton', { name: /^Daemon’s idle time/ })
    .first();
  const stored = await idle.inputValue();
  await idle.fill('3');
  const answer = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', {
    refuse: { status: 409, json: { error: 'Refused for this test.' } },
  });
  await save(settings).click();
  await answer.fetched;
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await expect(idle, 'the editor opened again shows the 3 being saved').toHaveValue('3');
  answer.release();
  // The refusal names the duration that wasn’t saved, as the lead decided on #2794.
  await expect(page.locator(`#ho-${a}-form-err`)).toHaveText(/^3 \S+ wasn’t saved: Refused for this test\.$/);
  await expect(idle, 'the refused duration goes back').toHaveValue(stored);
});

test('#2766 a host added late leaves the editor opened since alone', async ({ page }) => {
  const { settings } = await editing(page);
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: 'Add a host' }).click();
  await settings.getByRole('textbox', { name: 'SSH destination' }).fill('new.example.com');
  const answer = await holdAnswers(page, '**/api/hosts', (r) => r.method() === 'POST');
  await settings.getByRole('button', { name: 'Add host' }).click();
  await answer.fetched;
  await synced(page, app);
  await settings.getByRole('button', { name: 'All hosts' }).click();
  await settings.getByRole('option').filter({ hasText: A }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await atOnce(page).fill('7');
  answer.release();
  await expect(said(page, 'Added new.example.com')).toBeVisible();
  await expect(atOnce(page), 'alpha’s editor stays, with the typed 7').toHaveValue('7');
});

test('#2766 Profile come back to while its save is on its way shows what’s being saved, and saving there keeps it', async ({ page }) => {
  const settings = await openOn(page, 'profile');
  const first = await holdFirst(page, '**/api/me', 'PUT');
  const name = settings.getByRole('textbox', { name: 'Name' });
  await name.fill('Ada');
  await settings.getByRole('button', { name: 'Save profile' }).click();
  await first.sent;
  await tab(settings, 'Backends');
  await tab(settings, 'Profile');
  await expect.soft(name, 'the name being saved shows').toHaveValue('Ada');
  await expect.soft(page.locator('#pf-told'), 'agents aren’t told it yet').not.toContainText('Ada');
  first.release();
  await expect(said(page, 'Profile saved')).toBeVisible();
  await expect.soft(page.locator('#pf-told'), 'once it’s saved, they are').toContainText('Name: Ada');
  await settings.getByRole('textbox', { name: 'Pronouns' }).fill('they/them');
  await settings.getByRole('button', { name: 'Save profile' }).click();
  const saved = () => Object.values(app.store.state.people)[0]?.profile;
  await expect.poll(() => saved()?.pronouns, { message: 'the second save lands' }).toBe('they/them');
  expect(saved().name, 'the first save’s name stays').toBe('Ada');
});

test('#2766 a persona’s form opened again while its save is on its way shows what’s being saved, and saving there keeps it', async ({ page }) => {
  const p = app.rt.createPersona({ handle: `kept-${Date.now()}`, description: 'Old words' });
  const settings = await openOn(page, 'personas', p.id);
  const first = await holdFirst(page, '**/api/personas/*', 'PATCH');
  const does = settings.getByRole('textbox', { name: 'What it does' });
  await does.fill('First save');
  await save(settings).click();
  await first.sent;
  await settings.getByRole('button', { name: 'All personas' }).click();
  await tab(settings, 'Backends');
  await tab(settings, 'Personas');
  await settings.getByRole('option').filter({ hasText: p.handle }).dblclick();
  await expect.soft(does, 'the words being saved show').toHaveValue('First save');
  first.release();
  await expect(said(page, `Saved ${p.handle}`)).toBeVisible();
  await settings.getByRole('textbox', { name: 'Instructions' }).fill('New instructions');
  await save(settings).click();
  await expect.poll(() => app.store.state.personas[p.id].instructions, { message: 'the second save lands' }).toBe('New instructions');
  expect(app.store.state.personas[p.id].description, 'the first save’s words stay').toBe('First save');
});

/** A room of its own. */
function room() {
  const title = `Room ${Date.now()}`;
  app.rt.createThread({ projectId: Object.values(app.store.state.projects)[0].id, title, personaIds: [] });
  return { title, id: Object.values(app.store.state.threads).find((t) => t.title === title).id };
}

test('#2766 a room’s form opened again while its rename is on its way shows the new title, and saving there keeps it', async ({ page }) => {
  const { title, id } = room();
  const settings = await openOn(page, 'rooms');
  const open = () => settings.getByRole('option').filter({ hasText: title }).dblclick();
  await open();
  const first = await holdFirst(page, '**/api/threads/*', 'PATCH');
  const field = settings.getByRole('textbox', { name: 'Title' });
  await field.fill('Renamed');
  await save(settings).click();
  await first.sent;
  await settings.getByRole('button', { name: 'All rooms' }).click();
  await tab(settings, 'Backends');
  await tab(settings, 'Rooms');
  await open();
  await expect.soft(field, 'the title being saved shows').toHaveValue('Renamed');
  first.release();
  await expect.poll(() => app.store.state.threads[id].title, { message: 'the rename lands' }).toBe('Renamed');
  await expect(said(page, 'Saved Renamed')).toHaveCount(1);
  // The form opened again started from the rename, so with nothing changed since, Save sends nothing (#2794).
  let patches = 0;
  page.on('request', (r) => {
    if (r.method() === 'PATCH') patches++;
  });
  await save(settings).click();
  await expect(field, 'Save goes back to the list').toBeHidden();
  expect.soft(patches, 'and sends nothing').toBe(0);
  expect(app.store.state.threads[id].title, 'and the rename stays').toBe('Renamed');
});

test('#2766 a room’s save answered late doesn’t close Settings on another tab', async ({ page }) => {
  const { title, id } = room();
  const settings = await openOn(page, 'rooms', id);
  const answer = await holdAnswers(page, '**/api/threads/*', (r) => r.method() === 'PATCH');
  await settings.getByRole('textbox', { name: 'Title' }).fill(`${title} late`);
  await save(settings).click();
  await answer.fetched;
  await tab(settings, 'Backends');
  const here = settings.getByRole('spinbutton', { name: LABEL });
  await here.fill('9');
  answer.release();
  await expect(said(page, `Saved ${title} late`)).toBeVisible();
  await expect(here, 'Settings stays open, with the typed 9').toHaveValue('9');
});
