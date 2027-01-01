// Two saves of one Settings form whose answers come back out of order (#2794): an earlier save’s answer, accepted,
// refused or lost, never clears what a later save of the same field recorded, so a value put back after both is saved.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';
import { forms, me } from './settings-forms.mjs';

/** @type {any} */
let app;
/** @type {any} */
let fake;
/** @type {ReturnType<typeof forms>} */
let F;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('settings-answer-order-2794'));
  F = forms(app, fake);
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** Profile, with its first save’s answer held until release(), and its second lost after the server stored it. @param {import('@playwright/test').Page} page @param {any} [opts] */
async function profileHeldThenLost(page, opts) {
  await F.profile.setup(page);
  const s = await F.profile.open(page);
  let n = 0;
  const first = await holdAnswers(page, F.profile.url, (r) => r.method() === 'PUT' && n++ === 0, opts);
  let seen = 0;
  await page.route(F.profile.url, async (route) => {
    if (route.request().method() !== 'PUT' || seen++ !== 1) return route.fallback();
    await route.fetch();
    await route.abort('connectionreset');
  });
  return { s, pronouns: F.profile.input(s, 'pronouns'), first };
}

/**
 * Holds the first request of a method to url before it reaches the server, until release(). sent gives its body.
 * @param {import('@playwright/test').Page} page @param {string} url @param {string} method
 */
async function holdBeforeServer(page, url, method) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => {
    release = () => r(undefined);
  });
  /** @type {(body: any) => void} */
  let reached = () => {};
  /** @type {Promise<any>} */
  const sent = new Promise((r) => {
    reached = r;
  });
  let seen = 0;
  await page.route(url, async (route) => {
    if (route.request().method() !== method || seen++ !== 0) return route.fallback();
    reached(route.request().postDataJSON());
    await gate;
    return route.fallback();
  });
  return { release, sent };
}

/** The status toast that says a profile save was answered. @param {import('@playwright/test').Page} page */
const savedToast = (page) => page.getByRole('status').filter({ hasText: 'Profile saved' });

test('#2794 profile: an earlier save answered after a later one doesn’t stop the first value, typed again, from being saved', async ({ page }) => {
  await F.profile.setup(page);
  const s = await F.profile.open(page);
  const pronouns = F.profile.input(s, 'pronouns');
  let n = 0;
  const first = await holdAnswers(page, F.profile.url, (r) => r.method() === 'PUT' && n++ === 0);
  await pronouns.fill('first');
  await F.profile.save(s);
  await first.fetched;
  await pronouns.fill('second');
  await F.profile.save(s);
  await expect(savedToast(page), 'the second save is answered').toBeVisible();
  await savedToast(page).getByRole('button', { name: 'Dismiss' }).click();
  await expect(savedToast(page)).toHaveCount(0);
  first.release();
  await expect(savedToast(page), 'then the first').toBeVisible();
  expect(F.profile.stored('pronouns')).toBe('second');
  await pronouns.fill('first');
  await F.profile.save(s);
  await expect.poll(() => F.profile.stored('pronouns'), { message: 'the first value, typed again, is saved' }).toBe('first');
});

test('#2794 profile: an earlier save answered after a later one was lost doesn’t stop a value put back from being saved', async ({ page }) => {
  allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::/, { times: 3 });
  const { s, pronouns, first } = await profileHeldThenLost(page);
  await pronouns.fill('first');
  await F.profile.save(s);
  await first.fetched;
  await pronouns.fill('second');
  await F.profile.save(s);
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t save your profile' }), 'the second save’s answer is lost').toBeVisible();
  await expect.poll(() => F.profile.stored('pronouns'), { message: 'though it landed' }).toBe('second');
  first.release();
  await expect(savedToast(page), 'the first save is answered').toBeVisible();
  await pronouns.fill('first');
  await F.profile.save(s);
  await expect.poll(() => F.profile.stored('pronouns'), { message: 'the value put back is saved' }).toBe('first');
});

test('#2794 profile: an earlier save refused after a later one was lost doesn’t stop the old value, put back, from being saved', async ({ page }) => {
  allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::|status of 500/, { times: 4 });
  const { s, pronouns, first } = await profileHeldThenLost(page, { refuse: { status: 500, json: { error: 'Refused for this test.' } } });
  const was = await pronouns.inputValue();
  await pronouns.fill('first');
  await F.profile.save(s);
  await first.fetched;
  await pronouns.fill('second');
  await F.profile.save(s);
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t save your profile' }), 'the second save’s answer is lost').toBeVisible();
  await expect.poll(() => F.profile.stored('pronouns'), { message: 'though it landed' }).toBe('second');
  first.release();
  await expect(page.getByText(/Refused for this test/), 'the first save is refused').toBeVisible();
  await pronouns.fill(was);
  await F.profile.save(s);
  await expect.poll(() => F.profile.stored('pronouns'), { message: 'the value put back is saved' }).toBe(was);
});

test('#2794 profile: a refusal leaves alone the tab opened again while its own save of the same value is on its way', async ({ page }) => {
  allowPageError(page, /status of 500/);
  await F.profile.setup(page);
  const second = await holdBeforeServer(page, F.profile.url, 'PUT');
  let n = 0;
  const refuse = { status: 500, json: { error: 'Refused for this test.' } };
  const first = await holdAnswers(page, F.profile.url, (r) => r.method() === 'PUT' && n++ === 0, { refuse });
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
  expect((await second.sent).profile.pronouns, 'the tab’s own save sends the value again').toBe('mine');
  first.release();
  const refusal = page.getByRole('alert').filter({ hasText: 'Refused for this test' });
  await expect(refusal).toBeVisible();
  await expect.soft(refusal, 'which puts nothing back in a tab with its own save on its way').not.toContainText('mine');
  await expect.soft(pronouns, 'the field the person was shown stays').toHaveValue('mine');
  second.release();
  await expect(savedToast(page)).toBeVisible();
  await expect.soft(pronouns, 'and shows what was saved').toHaveValue('mine');
  await F.profile.save(s);
  await synced(page, app);
  expect(me(app).profile.pronouns, 'a Save with nothing typed keeps it').toBe('mine');
});
