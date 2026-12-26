// A Settings save whose answer is lost, or whose stored value isn’t the text sent (#2794). Nothing but the person
// changes a field: a lost answer leaves alone a form opened again that has a save of its own on its way, and puts a
// form back only to what’s stored now, so a save that landed isn’t undone or called unsaved. A save the server
// stores in its own form (a trailing space trimmed, two lines made one) isn’t another page’s change. A switch whose
// answer is lost stays as turned.

import { expect, test } from '@playwright/test';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { freshHost, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, frames, synced } from './postbox.mjs';
import { forms, HOST, me, openOn } from './settings-forms.mjs';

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

// ── A control that saves as it’s turned ─────────────────────────────────────────────

/**
 * Each control that saves as it’s turned: the stream event that brings its save, its route, how to open it turned
 * one way (ctx.s the dialog), the box or radio the person turns, how it shows turned (to) and after a lost answer
 * before the stream brings the save (lost), whether what’s stored is as turned, and where a refusal or a loss shows.
 * @type {Record<string, { event: string, url: string, method: string, to: string, lost: string, open: (page: import('@playwright/test').Page) => Promise<any>,
 *   control: (ctx: any) => import('@playwright/test').Locator, stored: (ctx: any) => boolean, says: (page: import('@playwright/test').Page, ctx: any) => import('@playwright/test').Locator }>}
 */
const SWITCHES = {
  'stand-in': {
    event: 'thread',
    to: 'true',
    lost: 'true',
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
    lost: 'false',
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
    // A mode shows only what the page has heard is stored, so it moves when the stream brings the save.
    lost: 'false',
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
    lost: 'true',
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

// Put back on any error, a stand-in whose save was stored showed off once its answer was lost, and stayed off when the
// stream brought the stored value, since its box doesn’t follow the stream. A lost answer isn’t a refusal.
for (const [name, k] of Object.entries(SWITCHES))
  test(`#2794 ${name}, answer lost after stored, event late: it stays as turned`, async ({ page }) => {
    allowPageError(page, LOST);
    await holdStreamEvents(page);
    const ctx = await k.open(page);
    const control = k.control(ctx);
    const was = k.to === 'true' ? 'false' : 'true';
    await expect(control).toHaveAttribute('aria-checked', was);
    await holdEvent(page, k.event);
    const [first] = await landedThenLost(page, k.url, k.method);
    await control.click();
    await first.fetched;
    expect(k.stored(ctx), 'the save was stored').toBe(true);
    first.go();
    await expect(k.says(page, ctx), 'the loss shows').toBeVisible();
    await frames(page);
    await expect(control, 'the control stays as the person turned it').toHaveAttribute('aria-checked', k.lost);
    await releaseEvent(page, k.event);
    await synced(page, app);
    await frames(page);
    await expect(control, 'and shows what’s stored once the stream brings it').toHaveAttribute('aria-checked', k.to);
    expect(k.stored(ctx), 'stored as turned').toBe(true);
  });

test('#2794 a control’s lost answer says the change may have been saved', async ({ page }) => {
  allowPageError(page, LOST);
  const k = SWITCHES['stand-in'];
  const ctx = await k.open(page);
  const [first] = await landedThenLost(page, k.url, k.method);
  await k.control(ctx).click();
  await first.fetched;
  first.go();
  await expect(k.says(page, ctx)).toContainText('Postbox didn’t answer, so the change may have been saved.');
});
