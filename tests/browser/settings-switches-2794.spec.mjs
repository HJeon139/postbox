// What a control that saves as it’s turned shows once its save is refused or its answer lost (#2794;
// app/js/switch-save.mjs): what the page holds as stored, and what’s stored once the stream has brought it.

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
  ({ app, fake } = await startHosts('settings-switches-2794'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const LOST = /ERR_CONNECTION_RESET|Failed to fetch|net::/;

/** Lets the control’s save land, then loses its answer when asked. @param {import('@playwright/test').Page} page @param {{ url: string, method: string }} k */
async function landThenLose(page, { url, method }) {
  /** @type {any} */
  const steps = {};
  steps.landed = new Promise((r) => (steps.land = r));
  const gate = new Promise((r) => (steps.lose = r));
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    await route.fetch();
    steps.land();
    await gate;
    await route.abort('connectionreset');
  });
  return steps;
}

/**
 * Each control that saves as it’s turned: the stream event that brings its save, its route, how to open it turned
 * one way (ctx.s the dialog), the box or radio the person turns, how it shows turned (to), whether what’s stored is
 * as turned, and where a refusal or a loss shows.
 * @type {Record<string, { event: string, url: string, method: string, to: string, open: (page: import('@playwright/test').Page) => Promise<any>,
 *   control: (ctx: any) => import('@playwright/test').Locator, stored: (ctx: any) => boolean, says: (page: import('@playwright/test').Page, ctx: any) => import('@playwright/test').Locator }>}
 */
const SWITCHES = {
  'stand-in': {
    event: 'thread',
    to: 'true',
    url: '**/api/threads/*',
    method: 'PATCH',
    async open(page) {
      const title = `Stand-in ${Date.now()}`;
      app.rt.createThread({ projectId: /** @type {any} */ (Object.values(app.store.state.projects)[0]).id, title, personaIds: [] });
      const id = /** @type {any} */ (Object.values(app.store.state.threads).find((/** @type {any} */ t) => t.title === title)).id;
      return { s: await openOn(app, page, 'rooms', id), id };
    },
    control: ({ s }) => s.getByRole('checkbox', { name: 'Stand in for me after an hour away' }),
    stored: ({ id }) => app.store.state.threads[id].standIn === true,
    says: (page) => page.getByRole('alert').filter({ hasText: 'Couldn’t change the stand-in' }),
  },
  'Suggest my next reply': {
    event: 'settings',
    to: 'false',
    url: '**/api/settings',
    method: 'PUT',
    async open(page) {
      app.store.emit('settings', { ...app.store.state.settings, suggestions: true });
      return { s: await openOn(app, page, 'appearance') };
    },
    control: ({ s }) => s.getByRole('checkbox', { name: 'Suggest my next reply' }),
    stored: () => app.store.state.settings.suggestions === false,
    says: (page) => page.getByRole('alert').filter({ hasText: 'Couldn’t change “Suggest my next reply”' }),
  },
  mode: {
    event: 'settings',
    to: 'true',
    url: '**/api/settings',
    method: 'PUT',
    async open(page) {
      app.store.emit('settings', { ...app.store.state.settings, theme: 'system' });
      return { s: await openOn(app, page, 'appearance') };
    },
    control: ({ s }) => s.getByRole('radio', { name: 'Dark' }),
    stored: () => app.store.state.settings.theme === 'dark',
    says: (page) => page.getByRole('alert').filter({ hasText: 'Couldn’t change the mode' }),
  },
  'keep up to date': {
    event: 'host.status',
    to: 'true',
    url: '**/api/hosts/*/keep-updated',
    method: 'PUT',
    async open(page) {
      const id = freshHost(app, fake, HOST);
      fake.set(id, { state: 'disconnected', keepUpdated: false });
      const s = await openOn(app, page, 'hosts');
      await s.getByRole('button', { name: `Edit settings for ${HOST}` }).click();
      return { s, id };
    },
    control: ({ s }) => s.getByRole('checkbox', { name: 'Keep Postbox up to date on this host' }),
    stored: ({ id }) => app.store.state.hostStatus[id]?.keepUpdated === true,
    says: (page, { id }) => page.locator(`#ho-${id}-keepUpdated-err`),
  },
};

// A lost answer says nothing of what was stored, so the control shows what the page holds, and follows the stream.
for (const [name, k] of Object.entries(SWITCHES))
  test(`#2794 ${name}, answer lost after stored, event late: it shows as turned once the stream brings it`, async ({ page }) => {
    allowPageError(page, LOST);
    await holdStreamEvents(page);
    const ctx = await k.open(page);
    const control = k.control(ctx);
    const was = k.to === 'true' ? 'false' : 'true';
    await expect(control).toHaveAttribute('aria-checked', was);
    await holdEvent(page, k.event);
    const first = await landThenLose(page, k);
    await control.click();
    await first.landed;
    expect(k.stored(ctx), 'the save was stored').toBe(true);
    first.lose();
    await expect(k.says(page, ctx), 'the loss shows').toBeVisible();
    await frames(page);
    await expect(control, 'the control shows what the page holds').toHaveAttribute('aria-checked', was);
    await releaseEvent(page, k.event);
    await synced(page, app);
    await frames(page);
    await expect(control, 'and shows what’s stored once the stream brings it').toHaveAttribute('aria-checked', k.to);
    expect(k.stored(ctx), 'stored as turned').toBe(true);
  });

for (const [name, k] of Object.entries(SWITCHES))
  test(`#2794 ${name}, lost before the server had it: it goes back to what’s stored`, async ({ page }) => {
    allowPageError(page, LOST);
    const ctx = await k.open(page);
    const control = k.control(ctx);
    const put = await holdAnswers(page, k.url, (r) => r.method() === k.method, { fail: true });
    await control.click();
    await put.fetched;
    put.release();
    await expect(k.says(page, ctx), 'the loss shows').toBeVisible();
    await frames(page);
    expect(k.stored(ctx), 'nothing was stored').toBe(false);
    await expect(control, 'and the control shows that').toHaveAttribute('aria-checked', k.to === 'true' ? 'false' : 'true');
  });

test('#2794 a stand-in turned on, off and on, the first refused last, shows on, as stored', async ({ page }) => {
  allowPageError(page, /status of 422/);
  await holdStreamEvents(page);
  const k = SWITCHES['stand-in'];
  const ctx = await k.open(page);
  await holdEvent(page, k.event);
  let n = 0;
  const refuse = { status: 422, json: { error: 'Refused for this test.' } };
  const first = await holdAnswers(page, k.url, (r) => r.method() === k.method && n++ === 0, { refuse });
  for (let i = 0; i < 3; i++) await k.control(ctx).click();
  await expect.poll(() => n, { message: 'all three are sent' }).toBe(3);
  await expect.poll(() => k.stored(ctx)).toBe(true);
  first.release();
  await expect(k.says(page, ctx)).toContainText('Refused for this test.');
  await releaseEvent(page, k.event);
  await synced(page, app);
  await frames(page);
  await expect(k.control(ctx)).toHaveAttribute('aria-checked', 'true');
});

test('#2794 a control’s lost answer says the change may have been saved', async ({ page }) => {
  allowPageError(page, LOST);
  const k = SWITCHES['stand-in'];
  const ctx = await k.open(page);
  const first = await landThenLose(page, k);
  await k.control(ctx).click();
  await first.landed;
  first.lose();
  await expect(k.says(page, ctx)).toContainText('Postbox didn’t answer, so the change may have been saved.');
});

// A refusal’s message says what happened and its next step what to do, so the line under a control or its toast shows both.
for (const [name, k] of Object.entries(SWITCHES))
  test(`#2794 ${name} refused: what it says names the refusal’s next step`, async ({ page }) => {
    allowPageError(page, /status of 409/);
    const ctx = await k.open(page);
    const refuse = { status: 409, json: { error: 'Refused for this test.', next: 'Try again once the test lets it.' } };
    const put = await holdAnswers(page, k.url, (r) => r.method() === k.method, { refuse });
    await k.control(ctx).click();
    await put.fetched;
    put.release();
    await expect(k.says(page, ctx)).toContainText('Refused for this test. Try again once the test lets it.');
  });
