// The button beside the version, its card and its dialogs (#2964; designs/architecture/live-update.md, “The click” and “Its
// place”), on what the server says of an update (server/update/updates.mjs), which a stand-in says here.

import { expect, test } from '@playwright/test';
import { holdUpdates } from '../../server/update/updates-of.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { axe } from './remote-hosts.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** @type {{ id: string }[]} */
let threads;
/** @type {any} what the page asks about and does */
let updates;
const NEW = { state: 'offered', version: '99.1.0', major: false, oneWay: false };

test.beforeAll(async () => {
  app = await startPostbox('update-button', { demo: false });
  app.store.emit('project', { id: 'pr_up', name: 'Up', folder: app.root });
  const ids = ['ada', 'ben', 'cyd', 'dov', 'eve'].map((handle) => app.rt.createPersona({ handle, backend: 'mock' }).id);
  threads = [
    app.rt.createThread({ projectId: 'pr_up', title: 'Room', personaIds: ids }),
    app.rt.createThread({ projectId: 'pr_up', title: 'Other', personaIds: ids.slice(0, 1) }),
  ];
});
test.afterAll(() => app?.stop());
failOnPageErrors(test);

const sessions = () => Object.values(app.store.state.sessions).filter((/** @type {any} */ se) => se.threadId === threads[0].id);
/** @param {any} shown */
const say = (shown) => {
  updates.shown = shown;
  app.store.tellStatus();
};
test.beforeEach(() => {
  updates = {
    shown: null,
    agents: sessions().map((/** @type {any} */ se) => se.id),
    jobs: [{ sessionId: /** @type {any} */ (sessions()[1]).id, label: 'npm test' }],
    did: /** @type {any[]} */ ([]),
    touches: () => ({ agents: updates.agents, jobs: updates.jobs }),
    start(/** @type {string} */ version) {
      updates.did.push(version);
      say({ state: 'finishing', version });
    },
    cancel() {
      updates.did.push('cancel');
      say(NEW);
    },
  };
  holdUpdates(app.rt, updates);
});

const button = (/** @type {import('@playwright/test').Page} */ page) => page.locator('.up-btn');
const card = (/** @type {import('@playwright/test').Page} */ page) => page.locator('.up-card');
const open = async (/** @type {import('@playwright/test').Page} */ page, shown = /** @type {any} */ (null)) => {
  updates.shown = shown;
  await page.goto(`${app.origin}/#/t/${threads[0].id}`);
  await synced(page, app);
};

test('a newer release shows a button beside the version, which moves and takes nothing', async ({ page }) => {
  await open(page);
  await expect(button(page)).toBeHidden();
  const before = await page.locator('.rail-foot').boundingBox();
  await page.locator('nav.rail a.row').first().focus();
  say(NEW);
  await expect(button(page)).toBeVisible();
  await expect(button(page)).toHaveText('v99.1.0');
  expect(await page.locator('.rail-foot').boundingBox()).toEqual(before);
  await expect(page.locator('nav.rail a.row').first()).toBeFocused();
  await expect(card(page)).toBeHidden();
  await expect(page.locator('.rail-build')).toBeInViewport({ ratio: 1 });
  say(null);
  await expect(button(page)).toBeHidden();
});

test('its card says who finishes first and which job stops, and Cancel changes nothing', async ({ page }) => {
  await open(page, NEW);
  const rail = page.locator('nav.rail');
  await page.setViewportSize({ width: 1280, height: 400 });
  const rows = await rail.evaluate((el) => el.scrollHeight);
  await button(page).click();
  await expect(card(page)).toContainText('Upgrade to v99.1.0?');
  await expect(card(page)).toContainText('Finish first · 30 min max');
  await expect(card(page).locator('.up-faces li > span')).toHaveText(['ada', 'ben', 'cyd']);
  await expect(card(page).locator('.up-faces .up-more')).toHaveText('+2');
  await expect(card(page).locator('.up-jobs li > span')).toHaveText('ben · npm test');
  await expect(card(page).getByRole('link', { name: 'Changelog' })).toHaveAttribute('href', 'https://github.com/HJeon139/postbox/blob/v99.1.0/CHANGELOG.md');
  expect(await rail.evaluate((el) => el.scrollHeight), 'it covers the list and moves none of it').toBe(rows);
  expect(await axe(page)).toEqual([]);
  // The room goes on meanwhile.
  updates.agents = updates.agents.slice(0, 1);
  updates.jobs = [];
  say({ ...NEW });
  await expect(card(page).locator('.up-faces li > span')).toHaveText(['ada']);
  await expect(card(page).locator('.up-jobs')).toHaveCount(0);
  await rail.evaluate((el) => (el.scrollTop = 20));
  await card(page)
    .getByRole('button', { name: 'Cancel' })
    .evaluate((el) => /** @type {HTMLElement} */ (el).click());
  await expect(card(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
  expect(await rail.evaluate((el) => el.scrollTop), 'and the list stays where it was').toBe(20);
  expect(updates.did).toEqual([]);
});

test('Upgrade goes to the version the card showed, and can be canceled while agents finish', async ({ page }) => {
  await open(page, NEW);
  await button(page).focus();
  await page.keyboard.press('Enter');
  say({ ...NEW, version: '99.2.0' });
  await expect(button(page)).toHaveText('v99.2.0');
  await expect(card(page)).toContainText('Upgrade to v99.1.0?');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(card(page).getByRole('button', { name: 'Upgrade' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card(page)).toHaveAccessibleName('Upgrading to v99.1.0');
  await expect(button(page)).toBeFocused();
  expect(updates.did).toEqual(['99.1.0']);
  // Another conversation’s sidebar has the card too, since the person opened it.
  await page.goto(`${app.origin}/#/t/${threads[1].id}`);
  await expect(card(page)).toHaveAccessibleName('Upgrading to v99.1.0');
  await card(page).getByRole('button', { name: 'Cancel update' }).click();
  await expect(card(page)).toBeHidden();
  await expect.poll(() => updates.did).toEqual(['99.1.0', 'cancel']);
  await expect(button(page)).toHaveAttribute('aria-expanded', 'false');
});

test('a page that didn’t ask for it opens nothing, and says when Postbox restarts', async ({ page }) => {
  await open(page);
  say({ state: 'finishing', version: '99.1.0' });
  await expect(button(page)).toHaveAccessibleName('v99.1.0: see the update under way');
  await expect(card(page)).toBeHidden();
  await button(page).click();
  await expect(card(page)).toContainText('Finishing');
  await page.keyboard.press('Escape');
  await expect(card(page)).toBeHidden();
  say({ state: 'closing', version: '99.1.0' });
  await expect(page.locator('.rail-build')).toHaveText('Restarting');
  await expect(button(page)).toBeHidden();
  say(null);
  await expect(page.locator('.rail-build')).toContainText('v');
});

test('a major version, or one with no way back, asks in a dialog', async ({ page }) => {
  await open(page, { ...NEW, major: true, oneWay: true });
  await button(page).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Upgrade to v99.1.0?');
  await expect(dialog).toContainText('can’t open your conversations again');
  await expect(dialog.locator('.up-faces li > span').first()).toHaveText('ada');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await axe(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Upgrade' }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page)).toHaveAccessibleName('Upgrading to v99.1.0');
  expect(updates.did).toEqual(['99.1.0']);
});

test('what went wrong is beside the version, and can be tried again when that can help', async ({ page }) => {
  await open(page, { state: 'failed', version: '99.1.0', why: 'start', said: 'It exited while it was starting.', again: false });
  await expect(button(page)).toHaveText('Update failed');
  await button(page).click();
  await expect(page.getByRole('dialog')).toContainText('v99.1.0 didn’t start');
  await expect(page.getByRole('dialog')).toContainText('It exited while it was starting.');
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  say({ state: 'failed', version: '99.1.0', why: 'download', again: true });
  await button(page).click();
  await expect(page.getByRole('dialog')).toContainText('v99.1.0 couldn’t be downloaded.');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(card(page)).toHaveAccessibleName('Upgrading to v99.1.0');
  say({ state: 'unverified' });
  await expect(button(page)).toHaveText('Check failed');
  await expect(card(page)).toBeHidden();
  await button(page).click();
  await expect(page.getByRole('dialog')).toContainText('couldn’t verify as its own');
});

test('with reduced motion it holds still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, NEW);
  await button(page).click();
  await card(page).getByRole('button', { name: 'Upgrade' }).click();
  await expect(card(page)).toHaveAccessibleName('Upgrading to v99.1.0');
  const moving = await page.locator('.rail-foot').evaluate((el) => el.getAnimations({ subtree: true }).length);
  expect(moving).toBe(0);
});
