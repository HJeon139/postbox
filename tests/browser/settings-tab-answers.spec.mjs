// A save answered after the person has left its tab of Settings, or closed Settings, changes nothing they’re working
// on now (#2766). Each of Profile, Projects, Personas and Rooms has its answer held back while the person types on
// Backends; Profile is also left and come back to, and closed and reopened, in the same window.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { failOnPageErrors, frames, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('settings-tab-answers');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const LABEL = 'Temporary agents at work at once';

/** @typedef {import('@playwright/test').Page} Page @typedef {import('@playwright/test').Locator} Locator */

/** Opens Settings on a tab, once the page has heard everything, and returns the sheet. @param {Page} page @param {string} tab @param {string | null} [id] */
async function openOn(page, tab, id = null) {
  await page.evaluate(([tab, id]) => import('/app/js/sheets.mjs').then((m) => m.openSettings(tab ?? undefined, id)), [tab, id]);
  return page.getByRole('dialog', { name: 'Settings' });
}

/**
 * Goes to Backends and starts typing 1 in its number, and marks that input, so a test can tell it wasn’t replaced.
 * @param {Page} page @param {Locator} settings
 */
async function typeOnBackends(page, settings) {
  await settings.getByRole('tab', { name: 'Backends' }).click();
  const here = settings.getByRole('spinbutton', { name: LABEL });
  await here.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('1');
  await page.evaluate(() => {
    /** @type {any} */ (window).__typingIn = document.activeElement;
  });
  return here;
}

/** Whether the input marked as typed in is still the one with focus. @param {Page} page */
const sameInput = (page) => page.evaluate(() => /** @type {any} */ (window).__typingIn === document.activeElement);

/**
 * Each tab’s save: what opens the tab on a form, the request its save sends, the save itself, and the toast that says
 * its answer was handled.
 * @type {{ tab: string, url: string, method: string, open: (page: Page) => Promise<Locator>, save: (page: Page, settings: Locator) => Promise<void>, saved: string }[]}
 */
const TABS = [
  {
    tab: 'Profile',
    url: '**/api/me',
    method: 'PUT',
    open: (page) => openOn(page, 'profile'),
    save: async (_page, settings) => {
      await settings.getByRole('textbox', { name: 'Name' }).fill('Ada');
      await settings.getByRole('button', { name: 'Save profile' }).click();
    },
    saved: 'Profile saved',
  },
  {
    tab: 'Projects',
    url: '**/api/projects/*/push-url',
    method: 'PUT',
    open: async (page) => {
      const settings = await openOn(page, 'projects');
      const project = Object.values(app.store.state.projects)[0];
      await settings.getByRole('button', { name: `Edit ${project.name}`, exact: true }).click();
      return settings;
    },
    save: async (_page, settings) => {
      await settings.getByRole('textbox', { name: 'Repository to push to' }).fill('https://github.com/owner/late.git');
      await settings.getByRole('button', { name: 'Save', exact: true }).click();
    },
    saved: 'Pushes you ask for go to https://github.com/owner/late.git',
  },
  {
    tab: 'Personas',
    url: '**/api/personas/*',
    method: 'PATCH',
    open: async (page) => {
      const persona = app.rt.createPersona({ handle: `late-${Date.now()}` });
      await synced(page, app);
      return openOn(page, 'personas', persona.id);
    },
    save: async (_page, settings) => {
      await settings.getByRole('textbox', { name: 'What it does' }).fill('Answers late.');
      await settings.getByRole('button', { name: 'Save', exact: true }).click();
    },
    saved: 'Saved late-',
  },
  {
    tab: 'Rooms',
    url: '**/api/threads/*',
    method: 'PATCH',
    open: async (page) => {
      const title = `Room ${Date.now()}`;
      app.rt.createThread({ projectId: Object.values(app.store.state.projects)[0].id, title, personaIds: [] });
      await synced(page, app);
      const settings = await openOn(page, 'rooms');
      await settings.getByRole('option', { name: new RegExp(title) }).click();
      await settings.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
      return settings;
    },
    save: async (_page, settings) => {
      await settings.getByRole('textbox', { name: 'Title' }).fill('Renamed late');
      await settings.getByRole('button', { name: 'Save', exact: true }).click();
    },
    saved: 'Saved Renamed late',
  },
];

for (const t of TABS) {
  test(`#2766 a ${t.tab} save answered after moving to Backends doesn’t replace the field being typed in`, async ({ page }) => {
    app.store.emit('settings', { helpersAtOnce: undefined });
    await page.goto(`${app.origin}/`);
    await synced(page, app);
    const settings = await t.open(page);
    const answer = await holdAnswers(page, t.url, (r) => r.method() === t.method);
    await t.save(page, settings);
    await answer.fetched;

    const here = await typeOnBackends(page, settings);
    answer.release();
    await expect(page.getByRole('status').filter({ hasText: t.saved }), 'the answer has been handled').toBeVisible();
    await synced(page, app);
    await frames(page);
    await expect.soft(here, 'the typed 1 is still in the field').toHaveValue('1');
    expect.soft(await sameInput(page), 'in the same input, with focus').toBe(true);
    await page.keyboard.type('2');
    await here.press('Tab');
    await expect.poll(() => app.store.state.settings.helpersAtOnce, { message: '12 is saved, as typed' }).toBe(12);
  });
}

test('#2766 a Profile save answered after leaving Profile and coming back doesn’t replace what’s typed there', async ({ page }) => {
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  const settings = await openOn(page, 'profile');
  const answer = await holdAnswers(page, '**/api/me', (r) => r.method() === 'PUT');
  const name = settings.getByRole('textbox', { name: 'Name' });
  await name.fill('Ada');
  await settings.getByRole('button', { name: 'Save profile' }).click();
  await answer.fetched;

  await settings.getByRole('tab', { name: 'Backends' }).click();
  await settings.getByRole('tab', { name: 'Profile' }).click();
  await name.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Grace');
  answer.release();
  await expect(page.getByRole('status').filter({ hasText: 'Profile saved' }), 'the answer has been handled').toBeVisible();
  await synced(page, app);
  await frames(page);
  await expect(name, 'what’s typed on coming back stays').toHaveValue('Grace');
});

test('#2766 a Profile save answered after Settings is closed and reopened on Backends doesn’t replace the field being typed in', async ({ page }) => {
  app.store.emit('settings', { helpersAtOnce: undefined });
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  let settings = await openOn(page, 'profile');
  const answer = await holdAnswers(page, '**/api/me', (r) => r.method() === 'PUT');
  await settings.getByRole('textbox', { name: 'Name' }).fill('Ada');
  await settings.getByRole('button', { name: 'Save profile' }).click();
  await answer.fetched;
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();

  settings = await openOn(page, 'profile');
  const here = await typeOnBackends(page, settings);
  answer.release();
  await expect(page.getByRole('status').filter({ hasText: 'Profile saved' }), 'the answer has been handled').toBeVisible();
  await synced(page, app);
  await frames(page);
  await expect.soft(here, 'the typed 1 is still in the field').toHaveValue('1');
  expect.soft(await sameInput(page), 'in the same input, with focus').toBe(true);
});
