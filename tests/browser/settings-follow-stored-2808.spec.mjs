// Appearance’s “Suggest my next reply” and a host’s keep-up-to-date move only when the stored value changes (#2808,
// case 4), as a room’s stand-in does (#2805): an unrelated event, or another control’s answer, heard while the
// person’s click is on its way doesn’t show the old value. Also what can happen in the same window: the click’s own
// event late, the click refused, and turned and turned back with the first answer slow.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { freshHost, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, frames, synced } from './postbox.mjs';
import { HOST, openOn } from './settings-forms.mjs';

/** @type {any} */
let app;
/** @type {any} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('settings-follow-stored-2808'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** @typedef {import('@playwright/test').Page} Page */

/**
 * Holds the first request of the method to url before the server has it, until release(). arrived resolves once it’s
 * held. @param {Page} page @param {string} url @param {string} method
 */
async function holdRequest(page, url, method) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => (release = () => r(undefined)));
  /** @type {() => void} */
  let reached = () => {};
  const arrived = new Promise((r) => (reached = () => r(undefined)));
  let n = 0;
  await page.route(url, async (route) => {
    if (route.request().method() !== method || n++ > 0) return route.fallback();
    reached();
    await gate;
    await route.continue();
  });
  return { arrived, release };
}

/** Lets the page hear everything the server did. @param {Page} page */
async function heard(page) {
  await synced(page, app);
  await frames(page);
}

/**
 * Each control: how to open it turned one way, the control, its save’s route, an unrelated change the server makes
 * while the click is on its way, and whether what’s stored is as turned.
 * @type {Record<string, { url: string, method: string, event: string, open: (page: Page) => Promise<any>,
 *   control: (ctx: any) => import('@playwright/test').Locator, unrelated: (ctx: any) => void, stored: (ctx: any) => boolean }>}
 */
const CONTROLS = {
  'Suggest my next reply': {
    url: '**/api/settings',
    method: 'PUT',
    event: 'settings',
    async open(page) {
      app.store.emit('settings', { ...app.store.state.settings, suggestions: true, helpersAtOnce: 2 });
      return { s: await openOn(app, page, 'appearance') };
    },
    control: ({ s }) => s.getByRole('checkbox', { name: 'Suggest my next reply' }),
    // Another setting, as another page or Backends saves it.
    unrelated: () => app.store.emit('settings', { ...app.store.state.settings, helpersAtOnce: (app.store.state.settings.helpersAtOnce ?? 2) + 1 }),
    stored: () => app.store.state.settings.suggestions === false,
  },
  'keep up to date': {
    url: '**/api/hosts/*/keep-updated',
    method: 'PUT',
    event: 'host.status',
    async open(page) {
      const id = freshHost(app, fake, HOST);
      fake.set(id, { state: 'disconnected', keepUpdated: false });
      const s = await openOn(app, page, 'hosts');
      await s.getByRole('button', { name: `Edit settings for ${HOST}` }).click();
      return { s, id };
    },
    control: ({ s }) => s.getByRole('checkbox', { name: 'Keep Postbox up to date on this host' }),
    // The host’s status moves on, as it does each time the host is heard from.
    unrelated: ({ id }) => fake.set(id, { ...fake.status(id), lastHeard: Date.now() }),
    stored: ({ id }) => app.store.state.hostStatus[id]?.keepUpdated === true,
  },
};

for (const [name, k] of Object.entries(CONTROLS)) {
  test(`#2808 ${name}: an unrelated event while the click is on its way doesn’t show the old value`, async ({ page }) => {
    const ctx = await k.open(page);
    const control = k.control(ctx);
    const was = await control.getAttribute('aria-checked');
    const turned = String(was !== 'true');
    const save = await holdRequest(page, k.url, k.method);
    await control.click();
    await save.arrived;
    await expect(control, 'it shows the click').toHaveAttribute('aria-checked', turned);
    k.unrelated(ctx);
    await heard(page);
    await expect.soft(control, 'still as clicked, after an unrelated event').toHaveAttribute('aria-checked', turned);
    save.release();
    await expect.poll(() => k.stored(ctx), { message: 'stored as turned' }).toBe(true);
    await heard(page);
    await expect(control, 'as stored').toHaveAttribute('aria-checked', turned);
  });

  test(`#2808 ${name}: its own event late, an unrelated event first: still as clicked, then as stored`, async ({ page }) => {
    await holdStreamEvents(page);
    const ctx = await k.open(page);
    const control = k.control(ctx);
    const turned = String((await control.getAttribute('aria-checked')) !== 'true');
    const save = await holdRequest(page, k.url, k.method);
    await control.click();
    await save.arrived;
    k.unrelated(ctx);
    await heard(page);
    await holdEvent(page, k.event);
    save.release();
    await expect.poll(() => k.stored(ctx), { message: 'stored as turned' }).toBe(true);
    await frames(page);
    await expect.soft(control, 'as clicked before its event').toHaveAttribute('aria-checked', turned);
    await releaseEvent(page, k.event);
    await heard(page);
    await expect(control, 'as stored').toHaveAttribute('aria-checked', turned);
  });

  test(`#2808 ${name}: refused after an unrelated event: back to what’s stored`, async ({ page }) => {
    allowPageError(page, /status of 422/);
    const ctx = await k.open(page);
    const control = k.control(ctx);
    const was = await control.getAttribute('aria-checked');
    const save = await holdAnswers(page, k.url, (r) => r.method() === k.method, { refuse: { status: 422, json: { error: 'Refused for this test.' } } });
    await control.click();
    await save.fetched;
    k.unrelated(ctx);
    await heard(page);
    save.release();
    await expect(page.getByText('Refused for this test.').first()).toBeVisible();
    await expect(control, 'back to what’s stored').toHaveAttribute('aria-checked', String(was));
    expect(k.stored(ctx), 'nothing stored').toBe(false);
  });
}

test('#2808 Suggest my next reply: the mode’s answer while the switch’s click is on its way doesn’t turn the switch back', async ({ page }) => {
  const k = CONTROLS['Suggest my next reply'];
  const ctx = await k.open(page);
  const control = k.control(ctx);
  await expect(control).toHaveAttribute('aria-checked', 'true');
  const save = await holdRequest(page, k.url, k.method);
  await control.click();
  await save.arrived;
  await ctx.s.getByRole('radio', { name: 'Dark' }).click();
  await expect(ctx.s.getByRole('radio', { name: 'Dark' }), 'the mode’s answer is in').toHaveAttribute('aria-checked', 'true');
  await heard(page);
  await expect.soft(control, 'the switch still shows the click').toHaveAttribute('aria-checked', 'false');
  save.release();
  await expect.poll(() => app.store.state.settings.suggestions).toBe(false);
  await heard(page);
  await expect(control).toHaveAttribute('aria-checked', 'false');
});

test('#2808 Suggest my next reply: turned off then on, the first answer slow, an unrelated event between: ends on what’s stored', async ({ page }) => {
  const k = CONTROLS['Suggest my next reply'];
  const ctx = await k.open(page);
  const control = k.control(ctx);
  let n = 0;
  const first = await holdAnswers(page, k.url, (r) => r.method() === k.method && n++ === 0);
  await control.click();
  await first.fetched;
  await control.click();
  await expect.poll(() => n, { message: 'both sent' }).toBe(2);
  await expect.poll(() => app.store.state.settings.suggestions, { message: 'the second stored' }).toBe(true);
  k.unrelated(ctx);
  await heard(page);
  await expect.soft(control, 'shows the second click').toHaveAttribute('aria-checked', 'true');
  first.release();
  await heard(page);
  await expect(control, 'as stored').toHaveAttribute('aria-checked', 'true');
});
