// Live events and the Hosts tab’s forms (#2766, onChange in app/js/hosts.mjs): the New host form isn’t repainted while
// hosts, statuses, personas, projects or a reload land, and an editor open on a host another page removes closes,
// while one open on a host that’s still there stays.

import { expect, test } from '@playwright/test';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-live-edits'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const A = 'alpha.example.com';
const B = 'beta.example.com';
const LABEL = 'Temporary agents at work at once';

/** @typedef {import('@playwright/test').Page} Page */

/** Marks the focused input, so a test can tell it wasn’t replaced. @param {Page} page */
const mark = (page) =>
  page.evaluate(() => {
    /** @type {any} */ (window).__typingIn = document.activeElement;
  });
/** Whether the marked input is still the one with focus. @param {Page} page */
const sameInput = (page) => page.evaluate(() => /** @type {any} */ (window).__typingIn === document.activeElement);

/** Two hosts, alpha and beta, with alpha’s editor open and 7 typed in its field. @param {Page} page */
async function editingAlpha(page) {
  const a = freshHost(app, fake, A);
  const b = app.rt.addHost({ name: B }).id;
  fake.set(a, { state: 'disconnected' });
  fake.set(b, { state: 'disconnected' });
  const settings = await openHosts(page, app);
  await settings.getByRole('option', { name: new RegExp(A) }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  const here = card(page, A).getByRole('spinbutton', { name: LABEL, exact: true });
  await here.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('7');
  await mark(page);
  return { a, b, settings, here };
}

test('#2766 the New host form keeps what’s typed through live host, status, persona, project and reload events', async ({ page }) => {
  const a = freshHost(app, fake, A);
  fake.set(a, { state: 'disconnected' });
  const settings = await openHosts(page, app);
  await settings.getByRole('button', { name: 'Add a host' }).click();
  const field = settings.getByRole('textbox', { name: 'SSH destination' });
  await field.click();
  await page.keyboard.type('user@new');
  await mark(page);

  app.rt.addHost({ name: B });
  fake.set(a, { state: 'connected' });
  app.rt.createPersona({ handle: `live-${Date.now()}` });
  const project = Object.values(app.store.state.projects)[0];
  app.store.emit('project', { ...project });
  await page.evaluate(() => import('/app/js/client.mjs').then((m) => m.load()));
  await synced(page, app);
  await expect.soft(field, 'what’s typed stays').toHaveValue('user@new');
  expect.soft(await sameInput(page), 'in the same input, with focus').toBe(true);

  await page.keyboard.type('.example.com');
  await settings.getByRole('button', { name: 'Add host' }).click();
  await expect.poll(() => Object.values(app.store.state.hosts).map((h) => h.name), { message: 'the host is added as typed' }).toContain('user@new.example.com');
});

test('#2766 an editor open on a host another page removes closes, and the tab shows the hosts left', async ({ page }) => {
  const { a, settings } = await editingAlpha(page);
  app.store.emit('host', { id: a, removed: true });
  await synced(page, app);
  await expect.soft(card(page, A), 'alpha’s card goes').toHaveCount(0);
  await expect.soft(settings.getByRole('spinbutton', { name: LABEL, exact: true }), 'with its editor').toHaveCount(0);
  await expect.soft(settings.getByRole('button', { name: 'Save', exact: true }), 'and its Save').toHaveCount(0);
  await expect(card(page, B), 'beta shows').toBeVisible();
  await expect(settings.getByRole('button', { name: `Edit settings for ${B}` }), 'with the list’s bar back').toBeVisible();
});

test('#2766 an editor stays open, with what’s typed, when another page removes a different host', async ({ page }) => {
  const { b, here } = await editingAlpha(page);
  app.store.emit('host', { id: b, removed: true });
  await synced(page, app);
  await expect.soft(here, 'alpha’s editor keeps the typed 7').toHaveValue('7');
  expect(await sameInput(page), 'in the same input, with focus').toBe(true);
});
