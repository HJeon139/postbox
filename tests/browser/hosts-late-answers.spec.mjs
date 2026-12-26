// A host’s Save answered after the person has moved to another host’s editor, opened the same host’s again or left
// the tab acts on nothing they’re working on now (#2766): it doesn’t close that editor, its refusal doesn’t show as
// that editor’s form error but in a toast naming its host, and a save in flight doesn’t hold another host’s Save. The
// same host’s editor opened again shows what’s being saved, and its Save waits for that save’s answer, so saving there
// doesn’t undo it. Each case holds the first host’s answer back.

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
  ({ app, fake } = await startHosts('hosts-late-answers'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const A = 'alpha.example.com';
const B = 'beta.example.com';
const LABEL = 'Temporary agents at work at once';

/** @typedef {import('@playwright/test').Page} Page */

/** A host’s field for temporary agents, in its editor. @param {Page} page @param {string} name */
const atOnce = (page, name) => card(page, name).getByRole('spinbutton', { name: LABEL, exact: true });

/** Picks a host in the list and opens its editor. @param {import('@playwright/test').Locator} settings @param {string} name */
async function edit(settings, name) {
  await settings.getByRole('option').filter({ hasText: name }).click();
  await settings.getByRole('button', { name: `Edit settings for ${name}` }).click();
}

/** Starts typing 7 in a host’s field, and marks the input, so a test can tell it wasn’t replaced. @param {Page} page @param {string} name */
async function typeIn(page, name) {
  const here = atOnce(page, name);
  await here.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('7');
  await page.evaluate(() => {
    /** @type {any} */ (window).__typingIn = document.activeElement;
  });
  return here;
}

/**
 * Two hosts. Saves 12 on alpha, with whatever `change` does to its editor first, and holds the answer back (or, with
 * fail, drops the connection on release), and the hosts’ events, so it’s the answer, not the save’s event, that
 * reaches the page after the person moved on (a save is done only when its answer says so, #2794). Then opens
 * `next`’s editor (beta’s, or alpha’s again after Cancel) and starts typing 7 there.
 * @param {Page} page @param {{ change?: (settings: import('@playwright/test').Locator) => Promise<void>, fail?: boolean, next?: string, events?: boolean }} [o]
 *   events: let the hosts’ events in
 */
async function saveThenEdit(page, { change, fail = false, next = B, events = false } = {}) {
  const a = freshHost(app, fake, A);
  const b = app.rt.addHost({ name: B }).id;
  fake.set(a, { state: 'disconnected' });
  fake.set(b, { state: 'disconnected' });
  await holdStreamEvents(page);
  const settings = await openHosts(page, app);
  await edit(settings, A);
  await atOnce(page, A).fill('12');
  await atOnce(page, A).press('Tab');
  await change?.(settings);
  if (!events) await holdEvent(page, 'host');
  const answer = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { fail });
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;
  if (next === A) await settings.getByRole('button', { name: 'Cancel' }).click();
  await edit(settings, next);
  const here = await typeIn(page, next);
  return { a, b, settings, answer, here };
}

/** Whether the input marked as typed in is still the one with focus. @param {Page} page */
const sameInput = (page) => page.evaluate(() => /** @type {any} */ (window).__typingIn === document.activeElement);

test('#2766 a host’s Save answered after moving to another host’s editor doesn’t close it', async ({ page }) => {
  const { a, settings, answer, here } = await saveThenEdit(page);
  await expect.soft(settings.getByRole('button', { name: 'Save', exact: true }), 'beta’s Save isn’t held by alpha’s save').toBeEnabled();
  answer.release();
  await expect(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'alpha’s answer has been handled').toBeVisible();
  await frames(page);
  await expect.soft(here, 'beta’s editor stays open, with the typed 7').toHaveValue('7');
  expect.soft(await sameInput(page), 'in the same input, with focus').toBe(true);
  await expect.poll(() => app.store.state.hosts[a].settings.helpersAtOnce, { message: 'alpha’s 12 was saved' }).toBe(12);
});

test('#2766 a host’s Save answered after its editor was closed and opened again doesn’t close it', async ({ page }) => {
  const { answer, here } = await saveThenEdit(page, { next: A });
  answer.release();
  await expect(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'the first save’s answer has been handled').toBeVisible();
  await frames(page);
  await expect.soft(here, 'the editor opened again stays open, with the typed 7').toHaveValue('7');
  expect.soft(await sameInput(page), 'in the same input, with focus').toBe(true);
});

/** Ways to leave a host’s editor and open it again while its save is on its way. */
const AGAIN = {
  'closed and opened again': (/** @type {import('@playwright/test').Locator} */ settings) => settings.getByRole('button', { name: 'Cancel' }).click(),
  'with the Hosts tab left and opened again': async (/** @type {import('@playwright/test').Locator} */ settings) => {
    await settings.getByRole('tab', { name: 'Backends' }).click();
    await settings.getByRole('tab', { name: 'Hosts' }).click();
  },
};

for (const [how, leave] of Object.entries(AGAIN)) {
  test(`#2766 a host’s editor ${how} while its save is on its way shows what’s saved, and saving there keeps it`, async ({ page }) => {
    const a = freshHost(app, fake, A);
    fake.set(a, { state: 'disconnected' });
    await holdStreamEvents(page);
    const settings = await openHosts(page, app);
    await edit(settings, A);
    await atOnce(page, A).fill('12');
    await atOnce(page, A).press('Tab');
    await holdEvent(page, 'host');
    const answer = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH');
    await settings.getByRole('button', { name: 'Save', exact: true }).click();
    await answer.fetched;
    await leave(settings);
    await edit(settings, A);
    await expect.soft(atOnce(page, A), 'the editor opened again shows the 12 being saved').toHaveValue('12');
    await expect.soft(page.locator(`#ho-${a}-save`), 'its Save waits for that save’s answer').toBeDisabled();
    answer.release();
    await expect(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'the first save’s answer has been handled').toBeVisible();
    await expect(page.locator(`#ho-${a}-save`), 'then its Save is on').toBeEnabled();
    await releaseEvent(page, 'host');
    await synced(page, app);
    await settings.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(atOnce(page, A), 'saving there closes the editor').toBeHidden();
    await synced(page, app);
    expect(app.store.state.hosts[a].settings.helpersAtOnce, 'the first save’s 12 stays saved').toBe(12);
  });
}

/** Ways out of the Hosts tab and back while a save’s answer never comes. */
const BACK = {
  'the Hosts tab left and opened again': AGAIN['with the Hosts tab left and opened again'],
  'Settings closed and opened again': async (/** @type {import('@playwright/test').Locator} */ settings) => {
    await settings.getByRole('button', { name: 'Close' }).click();
    await expect(settings).toBeHidden();
    await settings.page().evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('hosts')));
  },
};

for (const [how, leave] of Object.entries(BACK)) {
  test(`#2766 a host’s save whose answer never comes, once its event is in, doesn’t hold its Save after ${how}`, async ({ page }) => {
    const a = freshHost(app, fake, A);
    const pid = Object.keys(app.store.state.projects)[0];
    const folder = page.locator(`#ho-${a}-pf-${pid}`);
    fake.set(a, { state: 'disconnected' });
    const settings = await openHosts(page, app);
    await edit(settings, A);
    await atOnce(page, A).fill('12');
    await folder.fill('/srv/late');
    let patches = 0;
    const answer = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH' && patches++ === 0);
    await settings.getByRole('button', { name: 'Save', exact: true }).click();
    await answer.fetched;
    await synced(page, app);
    await leave(settings);
    await edit(settings, A);
    await expect.soft(atOnce(page, A), 'the editor shows the 12 saved').toHaveValue('12');
    await expect.soft(folder, 'and the project’s folder, which waits for the host’s answer').toHaveValue('/srv/late');
    await expect(page.locator(`#ho-${a}-save`), 'its Save is on, though the answer hasn’t come').toBeEnabled();
    expect(app.store.state.projects[pid].hostFolders?.[a], 'the folder isn’t sent before the host’s answer').toBeUndefined();
    await atOnce(page, A).fill('9');
    await atOnce(page, A).press('Tab');
    await page.locator(`#ho-${a}-save`).click();
    await expect(atOnce(page, A), 'saving there closes the editor').toBeHidden();
    expect(app.store.state.hosts[a].settings.helpersAtOnce, 'the 9 saved there').toBe(9);
    expect(app.store.state.projects[pid].hostFolders[a], 'and the folder shown there').toBe('/srv/late');
  });
}

test('#2766 a host’s save landing while its editor is open again turns its Save on, and focus stays on Cancel', async ({ page }) => {
  const a = freshHost(app, fake, A);
  fake.set(a, { state: 'disconnected' });
  await holdStreamEvents(page);
  const settings = await openHosts(page, app);
  await edit(settings, A);
  await atOnce(page, A).fill('12');
  await atOnce(page, A).press('Tab');
  await holdEvent(page, 'host');
  const answer = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await edit(settings, A);
  const cancel = page.locator(`#ho-${a}-cancel`);
  await cancel.focus();
  answer.release();
  await expect(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'the first save’s answer has been handled').toBeVisible();
  await expect(page.locator(`#ho-${a}-save`), 'its Save is on').toBeEnabled();
  await expect(cancel, 'Cancel keeps focus').toBeFocused();
  await releaseEvent(page, 'host');
  await synced(page, app);
  await expect(cancel, 'and keeps it once the event is in').toBeFocused();
  await expect.soft(atOnce(page, A), 'with the 12 saved').toHaveValue('12');
});

test('#2766 a host’s refusal that lands after moving to another host shows as its own, not as the other’s form error', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { b, answer, here } = await saveThenEdit(page, { change: (settings) => settings.getByRole('textbox', { name: 'SSH destination' }).fill(B) });
  answer.release();
  await expect(page.getByRole('alert').filter({ hasText: `${B} is already a host.` }), 'the refusal says which host it’s for').toContainText(
    `Couldn’t save ${A}`,
  );
  await expect.soft(page.locator(`#ho-${b}-form-err`), 'beta’s editor shows no form error').toBeHidden();
  await expect.soft(here, 'and keeps the typed 7').toHaveValue('7');
  expect.soft(await sameInput(page), 'in the same input, with focus').toBe(true);
});

test('#2766 a host’s save whose connection drops after moving to another host leaves that host’s editor alone', async ({ page }) => {
  allowPageError(page, /ERR_CONNECTION_RESET/);
  const { b, answer, here } = await saveThenEdit(page, { fail: true });
  answer.release();
  await expect(page.getByRole('alert').filter({ hasText: `Couldn’t save ${A}` }), 'the failure says which host it’s for').toBeVisible();
  await expect.soft(page.locator(`#ho-${b}-form-err`), 'beta’s editor shows no form error').toBeHidden();
  await expect.soft(here, 'and keeps the typed 7').toHaveValue('7');
  expect.soft(await sameInput(page), 'in the same input, with focus').toBe(true);
});

test('#2766 another host saved while the first host’s answer is held back closes its own editor, and the late answer closes nothing', async ({ page }) => {
  const { a, b, settings, answer, here } = await saveThenEdit(page);
  await here.press('Tab');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(here, 'beta’s Save closes beta’s editor').toBeHidden();
  await expect.poll(() => app.store.state.hosts[b].settings.helpersAtOnce, { message: 'beta’s 7 was saved' }).toBe(7);
  await edit(settings, B);
  answer.release();
  await expect(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'alpha’s answer has been handled').toBeVisible();
  await frames(page);
  await expect.soft(atOnce(page, B), 'beta’s editor, opened again, stays open').toHaveValue('7');
  expect.soft(app.store.state.hosts[a].settings.helpersAtOnce, 'alpha’s 12 was saved').toBe(12);
});

test('#2766 a host removed by another page while its answer is held back leaves the other host’s editor alone', async ({ page }) => {
  const { a, answer, here } = await saveThenEdit(page, { events: true });
  app.store.emit('host', { id: a, removed: true });
  await synced(page, app);
  await expect(card(page, B), 'only beta is left').toBeVisible();
  answer.release();
  await expect(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'alpha’s answer has been handled').toBeVisible();
  await frames(page);
  await expect.soft(here, 'beta’s editor stays open, with the typed 7').toHaveValue('7');
  expect.soft(await sameInput(page), 'in the same input, with focus').toBe(true);
  expect(await page.evaluate((id) => import('/app/js/client.mjs').then((m) => m.S().hosts[id] ?? null), a), 'alpha stays removed on the page').toBe(null);
});

test('#2766 a host’s refusal that lands after leaving the Hosts tab shows, and leaves the tab being typed in alone', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const a = freshHost(app, fake, A);
  app.rt.addHost({ name: B });
  fake.set(a, { state: 'disconnected' });
  const settings = await openHosts(page, app);
  await edit(settings, A);
  await settings.getByRole('textbox', { name: 'SSH destination' }).fill(B);
  const answer = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;
  await settings.getByRole('tab', { name: 'Backends' }).click();
  const here = settings.getByRole('spinbutton', { name: LABEL });
  await here.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('1');
  answer.release();
  await expect(page.getByRole('alert').filter({ hasText: `${B} is already a host.` }), 'the refusal shows, naming its host').toContainText(
    `Couldn’t save ${A}`,
  );
  await expect.soft(here, 'Backends keeps the typed 1').toHaveValue('1');
  await expect(here, 'with focus').toBeFocused();
});
