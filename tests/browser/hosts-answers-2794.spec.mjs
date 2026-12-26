// What #2794 leaves of a host’s save after #2784 (#2766), past what loses the person’s work (settings-kept-2794.spec.mjs):
// a save whose request never ends, Save’s state while one is on its way, a refusal after a later save succeeded, an
// older answer arriving after a newer one, a keep-up-to-date toggle refused after the person moved to another host or
// opened Settings again, and where an answer leaves focus once the person has moved it out of the editor.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, frames, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-after-2784'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const A = 'alpha.example.com';
const B = 'beta.example.com';
const LABEL = 'Temporary agents at work at once';
const REFUSAL = { status: 409, json: { error: 'Refused for this test.' } };

/** @typedef {import('@playwright/test').Page} Page @typedef {import('@playwright/test').Locator} Locator */

/** The host’s field for temporary agents, in its editor. @param {Page} page */
const atOnce = (page) => card(page, A).getByRole('spinbutton', { name: LABEL, exact: true });
/** The host’s Save. @param {Page} page @param {string} a */
const saveOf = (page, a) => page.locator(`#ho-${a}-save`);

/** How many listeners the page’s stream has. @param {Page} page */
const listeners = (page) => page.evaluate(() => import('/app/js/client.mjs').then(({ client }) => client.listeners.size));

/** Another page’s change to the host’s settings. @param {string} id @param {Record<string, unknown>} change */
const otherPageSets = (id, change) => {
  const host = app.store.state.hosts[id];
  app.store.emit('host', { ...host, settings: { ...host.settings, ...change } });
};

/** Opens the host’s editor again: Cancel, then Edit. @param {Locator} settings */
async function reopen(settings) {
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
}

/**
 * A host with its editor open, 12 typed in its field for temporary agents, and the page holding its stream’s events
 * when asked, so they land only when the test says.
 * @param {Page} page @param {{ hold?: boolean }} [o]
 */
async function typed(page, { hold = false } = {}) {
  const a = freshHost(app, fake, A);
  fake.set(a, { state: 'disconnected' });
  if (hold) await holdStreamEvents(page);
  const settings = await openHosts(page, app);
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  return { a, settings };
}

/**
 * Holds each PATCH of the host, in turn, before it reaches the server and again before its answer reaches the page.
 * Gives each one’s steps, by the order they were sent.
 * @param {Page} page @param {string} a
 */
async function gatedPatches(page, a) {
  /** @type {{ reached: Promise<void>, send: () => void, handled: Promise<void>, answer: () => void }[]} */
  const steps = [0, 1].map(() => {
    const s = /** @type {any} */ ({});
    s.reached = new Promise((r) => (s.arrive = r));
    s.go = new Promise((r) => (s.send = r));
    s.handled = new Promise((r) => (s.done = r));
    s.back = new Promise((r) => (s.answer = r));
    return s;
  });
  let n = 0;
  await page.route(`**/api/hosts/${a}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    const s = /** @type {any} */ (steps[n++]);
    s.arrive();
    await s.go;
    const response = await route.fetch();
    s.done();
    await s.back;
    await route.fulfill({ response });
  });
  return steps;
}

// Item 1: a save that neither arrives nor fails keeps Save held until its answer comes, as the person directing the
// room chose for #2784, since a time limit could undo a save that did land. Once it does end, it leaves nothing on the
// page’s stream: its listener goes with it.
test('#2794 a host’s save holds Save until it ends, and leaves no listener on the stream once it does', async ({ page }) => {
  allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch/);
  const { a, settings } = await typed(page);
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { fail: true });
  const before = await listeners(page);
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await patch.fetched;
  await expect.soft(saveOf(page, a), 'Save is held while the save is on its way').toHaveText('Saving…');
  patch.release();
  await expect(page.locator(`#ho-${a}-form-err`), 'the dropped save says so in its editor').toBeVisible();
  await expect.soft(saveOf(page, a), 'and its Save is on again').toHaveText('Save');
  await expect.soft(atOnce(page), 'with the 12 typed').toHaveValue('12');
  expect.soft(await listeners(page), 'and the save’s listener on the stream is gone').toBe(before);
});

// Item 2: Save waits with aria-disabled, as press-once.mjs’s controls do, never `disabled`: it stays in the tab order,
// so focus can rest on it, and turning on where focus rests is heard.
test('#2794 a host’s Save that waits for a save stays focusable, and turns on with focus still on it', async ({ page }) => {
  const { a, settings } = await typed(page, { hold: true });
  await holdEvent(page, 'host');
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await patch.fetched;
  const save = saveOf(page, a);
  await expect.soft(save, 'Save waits with aria-disabled').toHaveAttribute('aria-disabled', 'true');
  expect.soft(await save.evaluate((b) => /** @type {HTMLButtonElement} */ (b).disabled), 'not with disabled').toBe(false);
  await reopen(settings);
  await expect(save, 'the editor opened again waits for the save too').toHaveAttribute('aria-disabled', 'true');
  await save.focus();
  await expect(save, 'and keeps Save in the tab order').toBeFocused();
  await releaseEvent(page, 'host');
  await synced(page, app);
  await expect(save, 'once the save lands, Save is on').not.toHaveAttribute('aria-disabled', 'true');
  await expect(save, 'with focus still on it').toBeFocused();
  patch.release();
});

// Item 4: a refusal of the first save that lands after a second save of the same host succeeded is shown, and says
// it’s about the earlier save, so it doesn’t read as the second’s.
test('#2794 a refusal that lands after a later save of the host succeeded says it’s about the earlier save', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { a, settings } = await typed(page);
  let patches = 0;
  const first = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH' && patches++ === 0, { refuse: REFUSAL });
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await first.fetched;
  otherPageSets(a, { helpersAtOnce: 12 });
  await synced(page, app);
  await reopen(settings);
  await expect(saveOf(page, a), 'with what was sent on the page, Save is on in the editor opened again').toHaveText('Save');
  await atOnce(page).fill('9');
  await atOnce(page).press('Tab');
  await saveOf(page, a).click();
  await expect(atOnce(page), 'the second save closes the editor').toBeHidden();
  await expect.poll(() => app.store.state.hosts[a].settings.helpersAtOnce, { message: 'the 9 is saved' }).toBe(9);
  first.release();
  const alert = page.getByRole('alert').filter({ hasText: `Couldn’t save ${A}` });
  await expect(alert, 'the first save’s refusal shows').toBeVisible();
  await expect.soft(alert, 'and says it’s about the earlier save').toContainText(/earlier/i);
});

// Item 6: fold() checks the stream’s seq only, so an older save’s answer that arrives after a newer one put the older
// entry back until the events landed. Another page sets the 12 the first save sends, so its other editor may save 9.
test('#2794 an older save’s answer arriving after a newer one’s doesn’t put the older values back', async ({ page }) => {
  const { a, settings } = await typed(page, { hold: true });
  const [first, second] = await gatedPatches(page, a);
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await first.reached;
  otherPageSets(a, { helpersAtOnce: 12 });
  await synced(page, app);
  await holdEvent(page, 'host');
  await reopen(settings);
  await atOnce(page).fill('9');
  await atOnce(page).press('Tab');
  await saveOf(page, a).click();
  await second.reached;
  first.send();
  await first.handled;
  second.send();
  await second.handled;
  const shown = () => page.evaluate((id) => import('/app/js/client.mjs').then((m) => m.S().hosts[id].settings.helpersAtOnce), a);
  second.answer();
  await expect.poll(shown, { message: 'the newer save’s answer shows its 9' }).toBe(9);
  first.answer();
  // Each answer’s toast comes once it has been put into the page’s state; the stack hides all but the newest from roles.
  await expect(page.locator('#toasts .toast').filter({ hasText: `Saved ${A}` }), 'both answers are handled').toHaveCount(2);
  await frames(page);
  expect(await shown(), 'the older answer leaves the 9').toBe(9);
  await releaseEvent(page, 'host');
  await synced(page, app);
  expect(await shown(), 'as the events do').toBe(9);
});

// The keep-up-to-date toggle saves as it’s turned. Its refusal went under the toggle of the editor it came from, by id,
// so with another host’s editor open by then it showed nowhere, and stayed in the tab’s errors for the next editor.
test('#2794 a keep-up-to-date toggle refused after moving to another host’s editor says so, naming the host', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const a = freshHost(app, fake, A);
  const b = app.rt.addHost({ name: B }).id;
  fake.set(a, { state: 'disconnected' });
  fake.set(b, { state: 'disconnected' });
  const settings = await openHosts(page, app);
  await settings.getByRole('option').filter({ hasText: A }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  const put = await holdAnswers(page, `**/api/hosts/${a}/keep-updated`, (r) => r.method() === 'PUT', { refuse: REFUSAL });
  await card(page, A).getByRole('checkbox', { name: 'Keep Postbox up to date on this host' }).click();
  await put.fetched;
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('option').filter({ hasText: B }).click();
  await settings.getByRole('button', { name: `Edit settings for ${B}` }).click();
  const bToggle = card(page, B).getByRole('checkbox', { name: 'Keep Postbox up to date on this host' });
  await expect(bToggle).toBeVisible();
  put.release();
  await expect(
    page.getByRole('alert').filter({ hasText: A }).filter({ hasText: 'Refused for this test.' }),
    'the refusal shows, naming the host',
  ).toBeVisible();
  await expect.soft(page.locator(`#ho-${b}-keepUpdated-err`), 'and not under the other host’s toggle').toBeHidden();
  expect(app.store.state.hostStatus?.[a]?.keepUpdated, 'nothing was saved').not.toBe(true);
});

// The toggle’s refusal went under it only in the panel it was sent from, so with Settings closed and the same host’s
// editor opened again it fell to a toast, where `main` showed it under the toggle.
test('#2794 a keep-up-to-date toggle refused after Settings opened again shows under the same host’s toggle', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const a = freshHost(app, fake, A);
  fake.set(a, { state: 'disconnected', keepUpdated: false });
  const settings = await openHosts(page, app);
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  const put = await holdAnswers(page, `**/api/hosts/${a}/keep-updated`, (r) => r.method() === 'PUT', { refuse: REFUSAL });
  await card(page, A).getByRole('checkbox', { name: 'Keep Postbox up to date on this host' }).click();
  await put.fetched;
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('hosts')));
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  const toggle = card(page, A).getByRole('checkbox', { name: 'Keep Postbox up to date on this host' });
  await expect(toggle).toBeVisible();
  put.release();
  const under = page.locator(`#ho-${a}-keepUpdated-err`);
  await expect(under, 'the refusal shows under the toggle').toHaveText('Refused for this test.');
  await expect.soft(toggle, 'which shows what’s stored: off').toHaveAttribute('aria-checked', 'false');
  await expect.soft(page.locator('#toasts .toast').filter({ hasText: 'Refused for this test.' }), 'not in a toast').toHaveCount(0);
});

// The toggle’s refusal went to the Hosts tab that last drew the host’s editor, so a second Settings sheet, opened over
// the first from ⌘K and closed after it drew the same host’s editor, took it: the refusal fell to a toast and the
// toggle the person turned stayed on. It goes to the editor it was sent from while that’s still open, as on `main`.
test('#2794 a keep-up-to-date toggle refused after a second Settings sheet drew the host’s editor shows under the toggle turned', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const a = freshHost(app, fake, A);
  fake.set(a, { state: 'disconnected', keepUpdated: false });
  const sheets = page.getByRole('dialog', { name: 'Settings' });
  const lower = await openHosts(page, app);
  await lower.getByRole('button', { name: `Edit settings for ${A}` }).click();
  const put = await holdAnswers(page, `**/api/hosts/${a}/keep-updated`, (r) => r.method() === 'PUT', { refuse: REFUSAL });
  const toggle = lower.getByRole('region', { name: A, exact: true }).getByRole('checkbox', { name: 'Keep Postbox up to date on this host' });
  await toggle.click();
  await put.fetched;
  await page.keyboard.press('ControlOrMeta+k');
  await page.locator('.dialog.palette input').fill('Settings');
  await page.keyboard.press('Enter');
  await expect(sheets, 'a second Settings sheet opens over the first').toHaveCount(2);
  const upper = sheets.nth(1);
  await upper.getByRole('tab', { name: 'Hosts' }).click();
  await upper.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await expect(upper.getByRole('region', { name: A, exact: true }).getByRole('checkbox', { name: 'Keep Postbox up to date on this host' })).toBeVisible();
  await upper.getByRole('button', { name: 'Close' }).click();
  await expect(sheets, 'the first sheet stays, with the host’s editor open').toHaveCount(1);
  put.release();
  await expect(lower.locator(`#ho-${a}-keepUpdated-err`), 'the refusal shows under the toggle turned').toHaveText('Refused for this test.');
  await expect.soft(toggle, 'which goes back to what’s stored: off').toHaveAttribute('aria-checked', 'false');
  await expect.soft(page.locator('#toasts .toast').filter({ hasText: 'Refused for this test.' }), 'not in a toast').toHaveCount(0);
});

// A host’s answer moved focus to Save (refused) or Edit (accepted) wherever focus was. It moves focus only when
// focus is in that editor, as a persona’s and a room’s do: here the person has gone to the tab list meanwhile.
for (const [what, refuse] of /** @type {const} */ ([
  ['refused', true],
  ['accepted', false],
])) {
  test(`#2794 a host’s save ${what} while focus is on the tab list leaves focus there`, async ({ page }) => {
    allowPageError(page, /status of 409/);
    const { a, settings } = await typed(page);
    const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', refuse ? { refuse: REFUSAL } : {});
    await settings.getByRole('button', { name: 'Save', exact: true }).click();
    await patch.fetched;
    const tab = settings.getByRole('tab', { name: 'Hosts' });
    await tab.focus();
    patch.release();
    if (refuse) await expect(page.locator(`#ho-${a}-form-err`), 'the refusal shows in the editor').toBeVisible();
    else await expect(atOnce(page), 'the save closes the editor').toBeHidden();
    await frames(page);
    await expect(tab, 'focus stays on the tab').toBeFocused();
  });
}
