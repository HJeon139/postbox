// A value put back to what it was, on a Settings form (#2794): it’s sent again while a save that sent the other value
// isn’t known to have failed, since that save may have stored it. And a save the server stores in its own form, or
// that the page hasn’t heard of yet, isn’t another page’s change.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';
import { forms, HOST, me, openOn, typedBy } from './settings-forms.mjs';

/** @type {any} */
let app;
/** @type {any} */
let fake;
/** @type {ReturnType<typeof forms>} */
let F;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('settings-put-back-2794'));
  F = forms(app, fake);
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const NAMES = /** @type {const} */ (['profile', 'persona', 'room', 'project', 'host']);

for (const name of NAMES)
  test(`#2794 ${name}: a field put back after its save landed with the answer lost is saved`, async ({ page }) => {
    allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::/, { times: 3 });
    const form = F[name];
    const ctx = await form.setup(page);
    const s = await form.open(page, ctx);
    const f = form.fields[0];
    const input = form.input(s, f, ctx);
    const was = await input.inputValue();
    let n = 0;
    await page.route(form.url, async (route) => {
      if (route.request().method() !== form.method || n++) return route.fallback();
      await route.fetch();
      await route.abort('connectionreset');
    });
    await input.fill(typedBy(name, f, 'A'));
    await form.save(s);
    await expect.poll(() => form.stored(f, ctx), { message: 'the save landed' }).toBe(typedBy(name, f, 'A'));
    await expect(page.getByText(/offline/).first(), 'its answer is lost').toBeVisible();
    await synced(page, app);
    await expect.soft(s, 'which is no other page’s change').not.toContainText(/another page/i);
    await input.fill(was);
    await form.save(s);
    await expect.poll(() => form.stored(f, ctx), { message: 'the value put back is saved' }).toBe(was);
  });

test('#2794 room: a title put back while its rename is on its way is saved', async ({ page }) => {
  const ctx = await F.room.setup();
  const s = await F.room.open(page, ctx);
  const title = F.room.input(s);
  const was = await title.inputValue();
  let n = 0;
  const first = await holdAnswers(page, F.room.url, (r) => r.method() === 'PATCH' && n++ === 0);
  await title.fill('Oops');
  await title.press('Enter');
  await first.fetched;
  await title.fill(was);
  await title.press('Enter');
  await expect.poll(() => F.room.stored('title', ctx)).toBe(was);
  first.release();
  await synced(page, app);
  expect(F.room.stored('title', ctx)).toBe(was);
});

for (const name of /** @type {const} */ (['persona', 'room', 'project']))
  test(`#2794 ${name}: typing on after a save isn’t called another page’s change`, async ({ page }) => {
    const form = F[name];
    const ctx = await form.setup(page);
    const s = await form.open(page, ctx);
    const f = form.fields[0];
    const input = form.input(s, f, ctx);
    const answer = await holdAnswers(page, form.url, (r) => r.method() === form.method);
    // The server trims what a room and a project are sent.
    await input.fill(`${typedBy(name, f, 'A')} `);
    await form.save(s);
    await answer.fetched;
    await input.fill(`${typedBy(name, f, 'A')} more`);
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      w.saidOther = false;
      new MutationObserver(() => {
        if (document.querySelector('.other-page-row')) w.saidOther = true;
      }).observe(document.body, { subtree: true, childList: true });
    });
    answer.release();
    await expect(page.locator('.toast').first()).toBeVisible();
    await synced(page, app);
    await input.press('End');
    expect(await page.evaluate(() => /** @type {any} */ (window).saidOther), 'no notice, before or after the stream brings the save').toBe(false);
  });

test('#2794 profile: a first save refused leaves the account’s name in the tab opened again', async ({ page }) => {
  allowPageError(page, /status of 500/);
  for (const p of Object.values(app.store.state.people)) app.store.emit('person', { ...p, unsaved: true, profile: {} });
  const s = await openOn(app, page, 'profile');
  const name = s.getByRole('textbox', { name: 'Name', exact: true });
  const account = await name.inputValue();
  expect(account).not.toBe('');
  const answer = await holdAnswers(page, '**/api/me', (r) => r.method() === 'PUT', { refuse: { status: 500, json: { error: 'Refused for this test.' } } });
  await F.profile.input(s, 'pronouns').fill('they/them');
  await F.profile.save(s);
  await answer.fetched;
  await s.getByRole('tab', { name: 'Appearance' }).click();
  await s.getByRole('tab', { name: 'Profile' }).click();
  answer.release();
  await expect(page.getByText(/Refused for this test/)).toBeVisible();
  await expect(name).toHaveValue(account);
  await page.unrouteAll({ behavior: 'wait' });
  await F.profile.input(s, 'timezone').fill('Europe/Paris');
  await F.profile.save(s);
  await expect.poll(() => me(app)?.profile?.timezone).toBe('Europe/Paris');
  expect(me(app).profile.name, 'and the next save sends it, as its help says').toBe(account);
});

test('#2794 host: a duration saved in another unit and typed on isn’t called another page’s change', async ({ page }) => {
  const ctx = await F.host.setup();
  const s = await F.host.open(page);
  const idle = s.locator(`#ho-${ctx.a}-idleTimeout`);
  const answer = await holdAnswers(page, F.host.url, (r) => r.method() === 'PATCH');
  // 60 min is stored, and shown when the editor is next opened, as 1 h.
  await idle.fill('60');
  await F.host.save(s);
  await answer.fetched;
  await synced(page, app);
  await idle.fill('90');
  answer.release();
  await expect(page.getByRole('status').filter({ hasText: `Saved ${HOST}` })).toBeVisible();
  await expect(idle).toHaveValue('90');
  await expect(s).not.toContainText(/another page/i);
});

test('#2794 persona: another page’s long value stays inside the form at 375 px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const ctx = await F.persona.setup();
  const s = await F.persona.open(page, ctx);
  await F.persona.input(s, 'description').fill('mine');
  F.persona.theirs('description', 'z'.repeat(200), ctx);
  const row = s.locator('.other-page-row');
  await expect(row).toBeVisible();
  expect(await row.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test('#2794 profile: a refusal leaves what was typed over the value it sent in the tab opened again', async ({ page }) => {
  allowPageError(page, /status of 500/);
  await F.profile.setup(page);
  const s = await F.profile.open(page);
  const pronouns = F.profile.input(s, 'pronouns');
  const answer = await holdAnswers(page, '**/api/me', (r) => r.method() === 'PUT', { refuse: { status: 500, json: { error: 'Refused for this test.' } } });
  await pronouns.fill('first');
  await F.profile.save(s);
  await answer.fetched;
  await s.getByRole('tab', { name: 'Appearance' }).click();
  await s.getByRole('tab', { name: 'Profile' }).click();
  await expect(pronouns).toHaveValue('first');
  await pronouns.fill('second');
  answer.release();
  await expect(page.getByText(/Refused for this test/)).toBeVisible();
  await expect(pronouns).toHaveValue('second');
});

test('#2794 profile: another page’s change to the very value typed here raises no notice', async ({ page }) => {
  await F.profile.setup(page);
  const s = await F.profile.open(page);
  await F.profile.input(s, 'pronouns').fill('same');
  F.profile.theirs('pronouns', 'other');
  await synced(page, app);
  await expect(s, 'a different value does').toContainText(/another page/i);
  F.profile.theirs('pronouns', 'same');
  await synced(page, app);
  await expect(s).not.toContainText(/another page/i);
});

// A host’s Save waits for the answer of the save on its way, so there the value is put back meanwhile and saved after.
for (const name of /** @type {const} */ (['profile', 'persona', 'project', 'host']))
  test(`#2794 ${name}: a field put back while its save is on its way is saved`, async ({ page }) => {
    const form = F[name];
    const ctx = await form.setup(page);
    const s = await form.open(page, ctx);
    const f = form.fields[0];
    const input = form.input(s, f, ctx);
    const was = await input.inputValue();
    let n = 0;
    const first = await holdAnswers(page, form.url, (r) => r.method() === form.method && n++ === 0);
    await input.fill(typedBy(name, f, 'A'));
    await form.save(s);
    await first.fetched;
    await input.fill(was);
    if (name === 'host') first.release();
    await form.save(s);
    await expect.poll(() => n, { message: 'the value put back is sent' }).toBe(2);
    await expect.poll(() => form.stored(f, ctx), { message: 'and saved' }).toBe(was);
    first.release();
    await synced(page, app);
    expect(form.stored(f, ctx)).toBe(was);
    await expect.soft(s).not.toContainText(/another page/i);
  });

// Every field of a host’s editor, the short name too (#2807), changed, saved and changed back. A folder goes in a
// request of its own.
const HOST_FIELDS = ['helpersAtOnce', 'nodePath', 'folder', 'short'];
const hostRequest = (/** @type {string} */ f) => (f === 'folder' ? ['**/api/projects/*/hosts/*/folder', 'PUT'] : [F.host.url, F.host.method]);

for (const f of HOST_FIELDS)
  test(`#2807 host ${f}: put back after its save landed with the answer lost, it’s saved`, async ({ page }) => {
    allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::/, { times: 3 });
    const ctx = await F.host.setup();
    const s = await F.host.open(page);
    const input = F.host.input(s, f, ctx);
    const was = await input.inputValue();
    const [url, method] = hostRequest(f);
    let n = 0;
    await page.route(url, async (route) => {
      if (route.request().method() !== method || n++) return route.fallback();
      await route.fetch();
      await route.abort('connectionreset');
    });
    await input.fill(typedBy('host', f, 'A'));
    await F.host.save(s);
    await expect.poll(() => F.host.stored(f, ctx), { message: 'the save landed' }).toBe(typedBy('host', f, 'A'));
    await expect(page.getByText(/offline/).first(), 'its answer is lost').toBeVisible();
    await synced(page, app);
    await input.fill(was);
    await F.host.save(s);
    await expect.poll(() => n, { message: 'the value put back is sent' }).toBe(2);
    await expect.poll(() => F.host.stored(f, ctx), { message: 'and saved' }).toBe(was);
  });

for (const f of HOST_FIELDS)
  test(`#2807 host ${f}: put back while its save’s answer is slow, it’s saved`, async ({ page }) => {
    const ctx = await F.host.setup();
    const s = await F.host.open(page);
    const input = F.host.input(s, f, ctx);
    const was = await input.inputValue();
    const [url, method] = hostRequest(f);
    let n = 0;
    const first = await holdAnswers(page, url, (r) => r.method() === method && n++ === 0);
    await input.fill(typedBy('host', f, 'A'));
    await F.host.save(s);
    await first.fetched;
    await input.fill(was);
    first.release();
    await expect(page.getByRole('status').filter({ hasText: `Saved ${HOST}` })).toBeVisible();
    await F.host.save(s);
    await expect.poll(() => n, { message: 'the value put back is sent' }).toBe(2);
    await expect.poll(() => F.host.stored(f, ctx), { message: 'and saved' }).toBe(was);
  });
