// A Settings save whose answer is lost, or whose stored value isn’t the text sent (#2794). Nothing but the person
// changes a field: a lost answer leaves alone a form opened again that has a save of its own on its way, and puts a
// form back only to what’s stored now, so a save that landed isn’t undone or called unsaved. A save the server
// stores in its own form (a trailing space trimmed, two lines made one) isn’t another page’s change.

import { expect, test } from '@playwright/test';
import { startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';
import { forms, HOST, me } from './settings-forms.mjs';

/** @type {any} */
let app;
/** @type {any} */
let fake;
/** @type {ReturnType<typeof forms>} */
let F;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('settings-lost-answers-2794'));
  F = forms(app, fake);
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const ANOTHER = /another page/i;
const LOST = /ERR_CONNECTION_RESET|Failed to fetch|net::/;

/** @typedef {{ go: () => void, fetched: Promise<void>, handled: () => void, open: Promise<void> }} Gate */

/**
 * Holds a route’s first two saves: the first after the server handled it, then fails it as a lost connection; the
 * second, when asked, after the server handled it, then answers it. Others pass.
 * @param {import('@playwright/test').Page} page @param {string} url @param {string} method @param {{ holdSecond?: boolean }} [opts]
 */
async function landedThenLost(page, url, method, { holdSecond = false } = {}) {
  let n = 0;
  /** @type {Gate[]} */
  const gates = [0, 1].map(() => {
    /** @type {any} */
    const g = {};
    g.open = new Promise((r) => {
      g.go = r;
    });
    g.fetched = new Promise((r) => {
      g.handled = r;
    });
    return g;
  });
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    const i = n++;
    if (i === 0) {
      await route.fetch();
      gates[0].handled();
      await gates[0].open;
      return route.abort('connectionreset');
    }
    if (i === 1 && holdSecond) {
      const response = await route.fetch();
      gates[1].handled();
      await gates[1].open;
      return route.fulfill({ response });
    }
    return route.fallback();
  });
  return gates;
}

/** Alpha’s editor open, with its two fields this file changes. @param {import('@playwright/test').Page} page */
async function hostEditor(page) {
  const ctx = await F.host.setup();
  const s = await F.host.open(page);
  return { ctx, s, atOnce: F.host.input(s, 'helpersAtOnce', ctx), node: F.host.input(s, 'nodePath', ctx) };
}

test('#2794 hosts: a save that landed with its answer lost leaves the editor opened again showing what’s stored', async ({ page }) => {
  allowPageError(page, LOST, { times: 3 });
  const { ctx, s, atOnce } = await hostEditor(page);
  const [first] = await landedThenLost(page, `**/api/hosts/${ctx.a}`, 'PATCH');
  await atOnce.fill('12');
  await F.host.save(s);
  await first.fetched;
  await expect.poll(() => app.store.state.hosts[ctx.a].settings.helpersAtOnce).toBe(12);
  await synced(page, app);
  await s.getByRole('button', { name: 'Cancel' }).click();
  await s.getByRole('button', { name: `Edit settings for ${HOST}` }).click();
  await expect(atOnce).toHaveValue('12');
  first.go();
  const error = page.locator(`#ho-${ctx.a}-form-err`);
  await expect(error, 'the lost answer shows in the editor').not.toHaveText('');
  await expect.soft(atOnce, 'the editor shows what’s stored, 12').toHaveValue('12');
  await expect.soft(error, 'and doesn’t call the stored 12 unsaved').not.toContainText('12 wasn’t saved');
  await expect.soft(s, 'nor another page’s').not.toContainText(ANOTHER);
});

test('#2794 hosts: a lost answer leaves alone the editor opened again while its own save is on its way', async ({ page }) => {
  allowPageError(page, LOST, { times: 3 });
  const { ctx, s, atOnce, node } = await hostEditor(page);
  const [first, second] = await landedThenLost(page, `**/api/hosts/${ctx.a}`, 'PATCH', { holdSecond: true });
  await atOnce.fill('12');
  await F.host.save(s);
  await first.fetched;
  await expect.poll(() => app.store.state.hosts[ctx.a].settings.helpersAtOnce).toBe(12);
  await synced(page, app);
  await s.getByRole('button', { name: 'Cancel' }).click();
  await s.getByRole('button', { name: `Edit settings for ${HOST}` }).click();
  await expect(atOnce).toHaveValue('12');
  await node.fill('/opt/mine/bin/node');
  await expect(s.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  await F.host.save(s);
  await second.fetched;
  first.go();
  await expect(page.getByText(/Couldn’t save|connection|fetch/i).first()).toBeVisible();
  await expect.soft(atOnce, 'the field the person was shown stays').toHaveValue('12');
  second.go();
  await expect.poll(() => app.store.state.hosts[ctx.a].settings.nodePath).toBe('/opt/mine/bin/node');
  await synced(page, app);
  if (await atOnce.isVisible()) {
    await F.host.save(s);
    await synced(page, app);
  }
  expect(app.store.state.hosts[ctx.a].settings.helpersAtOnce, 'the 12 that landed stays').toBe(12);
});

test('#2794 profile: a lost first save leaves alone the tab opened again while its own save is on its way', async ({ page }) => {
  allowPageError(page, LOST, { times: 3 });
  await F.profile.setup(page);
  const [first, second] = await landedThenLost(page, '**/api/me', 'PUT', { holdSecond: true });
  let s = await F.profile.open(page);
  await F.profile.input(s, 'pronouns').fill('mine');
  await F.profile.save(s);
  await first.fetched;
  await s.getByRole('tab', { name: 'Appearance' }).click();
  await s.getByRole('tab', { name: 'Profile' }).click();
  s = page.getByRole('dialog', { name: 'Settings' });
  const pronouns = F.profile.input(s, 'pronouns');
  await expect(pronouns).toHaveValue('mine');
  await F.profile.input(s, 'timezone').fill('Europe/Paris');
  await F.profile.save(s);
  await second.fetched;
  first.go();
  await expect(page.getByText(/Couldn’t save your profile/).first()).toBeVisible();
  await expect.soft(pronouns, 'the field the person was shown stays').toHaveValue('mine');
  second.go();
  await expect(page.getByRole('status').filter({ hasText: 'Profile saved' })).toBeVisible();
  await synced(page, app);
  await expect.soft(pronouns, 'and shows what the person saved').toHaveValue('mine');
  await F.profile.save(s);
  await synced(page, app);
  expect(me(app).profile.pronouns, 'a Save with nothing typed keeps it').toBe('mine');
});

test('#2794 profile: a save the server stores in its own form isn’t another page’s change', async ({ page }) => {
  await F.profile.setup(page);
  const s = await F.profile.open(page);
  await s.getByRole('textbox', { name: 'Preferences' }).fill('Short replies.\nAmerican spelling.');
  await F.profile.input(s, 'pronouns').fill('she/her ');
  await s.getByRole('textbox', { name: 'Also written as' }).fill('github:ada');
  await F.profile.save(s);
  await expect.poll(() => me(app)?.profile?.preferences).toBe('Short replies. American spelling.');
  await synced(page, app);
  await expect(s).not.toContainText(ANOTHER);
  const puts = [];
  page.on('request', (r) => r.method() === 'PUT' && r.url().endsWith('/api/me') && puts.push(r));
  await F.profile.save(s);
  await expect(page.getByRole('status').filter({ hasText: 'Nothing to save' }), 'and Save again has nothing to send').toBeVisible();
  expect(puts).toEqual([]);
});
