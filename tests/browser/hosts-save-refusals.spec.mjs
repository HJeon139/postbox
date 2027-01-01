// A host’s save is saved only when its own answer says so (#2794): a stream event that leaves the page holding what it
// sent doesn’t make a failed or refused save “Saved”, and a refusal reaches the editor of that host opened again while
// the save was on its way, which goes back to the stored values. Each case holds the save’s answer back.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, frames, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-save-refusals'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const A = 'alpha.example.com';
const LABEL = 'Temporary agents at work at once';
const REFUSAL = { status: 409, json: { error: 'Refused for this test.' } };

/** @typedef {import('@playwright/test').Page} Page */

/** The host’s field for temporary agents, in its editor. @param {Page} page */
const atOnce = (page) => card(page, A).getByRole('spinbutton', { name: LABEL, exact: true });

/** A host with its editor open, the project’s folder field, and what the field for temporary agents held. @param {Page} page */
async function editing(page) {
  const a = freshHost(app, fake, A);
  fake.set(a, { state: 'disconnected' });
  const pid = Object.keys(app.store.state.projects)[0];
  const settings = await openHosts(page, app);
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  return { a, pid, settings, folder: page.locator(`#ho-${a}-pf-${pid}`), stored: await atOnce(page).inputValue() };
}

/** Another page’s change to the host’s field for temporary agents. @param {string} id @param {number} n */
const otherPageSets = (id, n) => {
  const host = app.store.state.hosts[id];
  app.store.emit('host', { ...host, settings: { ...host.settings, helpersAtOnce: n } });
};

// A folder-only save sends the host nothing (#2794), so the request dropped is the folder’s own.
test('#2794 a folder-only save whose request is dropped shows the failure in its editor, and saves no folder', async ({ page }) => {
  allowPageError(page, /ERR_CONNECTION_RESET/);
  const { a, pid, settings, folder } = await editing(page);
  await folder.fill('/srv/folder-only');
  await folder.press('Tab');
  let patches = 0;
  page.on('request', (r) => {
    if (r.method() === 'PATCH') patches++;
  });
  const patch = await holdAnswers(page, `**/api/projects/${pid}/hosts/${a}/folder`, (r) => r.method() === 'PUT', { fail: true });
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await patch.fetched;
  app.rt.addHost({ name: 'beta.example.com' });
  await synced(page, app);
  patch.release();
  await expect(page.locator(`#ho-${a}-form-err`), 'the failure shows in the editor').toContainText('offline');
  await expect.soft(folder, 'which stays open, with the folder typed').toHaveValue('/srv/folder-only');
  await expect.soft(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'and nothing says it was saved').toHaveCount(0);
  expect.soft(patches, 'the host is sent nothing').toBe(0);
  expect(app.store.state.projects[pid].hostFolders?.[a], 'the folder isn’t saved').toBeUndefined();
});

test('#2794 our refusal shows in the editor though another page set the same value meanwhile', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { a, settings } = await editing(page);
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { refuse: REFUSAL });
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await patch.fetched;
  otherPageSets(a, 12);
  await synced(page, app);
  patch.release();
  await expect(page.locator(`#ho-${a}-form-err`), 'the refusal shows in the editor').toHaveText('Refused for this test.');
  await expect.soft(atOnce(page), 'which stays open').toHaveValue('12');
  await frames(page);
  await expect.soft(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'and nothing says it was saved').toHaveCount(0);
});

/** A save’s answer that isn’t a success: a refusal, or a dropped connection. */
const FAILS = {
  refused: { opts: { refuse: REFUSAL }, says: 'Refused for this test.', error: /status of 409/ },
  dropped: { opts: { fail: true }, says: 'offline', error: /ERR_CONNECTION_RESET/ },
};

/** Ways to leave a host’s editor and open it again while its save is on its way. */
const AGAIN = {
  'closed and opened again': (/** @type {import('@playwright/test').Locator} */ settings) => settings.getByRole('button', { name: 'Cancel' }).click(),
  'opened again after leaving the Hosts tab': async (/** @type {import('@playwright/test').Locator} */ settings) => {
    await settings.getByRole('tab', { name: 'Backends' }).click();
    await settings.getByRole('tab', { name: 'Hosts' }).click();
  },
};

for (const [how, { opts, says, error }] of Object.entries(FAILS))
  for (const [again, leave] of Object.entries(AGAIN))
    test(`#2794 a host’s save ${how} after its editor was ${again} shows there, with the stored values`, async ({ page }) => {
      allowPageError(page, error);
      const { a, settings, folder, stored } = await editing(page);
      await atOnce(page).fill('12');
      await folder.fill('/srv/not-saved');
      await folder.press('Tab');
      const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', opts);
      await settings.getByRole('button', { name: 'Save', exact: true }).click();
      await patch.fetched;
      await leave(settings);
      await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
      await expect.soft(atOnce(page), 'the editor opened again shows the 12 being saved').toHaveValue('12');
      patch.release();
      await expect(page.locator(`#ho-${a}-form-err`), 'the failure shows in the editor opened again').toContainText(says);
      await expect.soft(atOnce(page), 'which shows the stored value, not the one that wasn’t saved').toHaveValue(stored);
      await expect.soft(folder, 'and the stored folder').toHaveValue('');
      await expect.soft(page.locator(`#ho-${a}-save`), 'with its Save on').toBeEnabled();
    });

test('#2794 a refusal keeps what was typed in the editor opened again since, and sets back only the values it sent', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { a, settings, folder, stored } = await editing(page);
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { refuse: REFUSAL });
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await patch.fetched;
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await folder.fill('/srv/typed');
  patch.release();
  // It names the value it put back, as the lead decided on #2794.
  await expect(page.locator(`#ho-${a}-form-err`), 'the refusal shows in the editor opened again').toHaveText('12 wasn’t saved: Refused for this test.');
  await expect.soft(folder, 'which keeps the folder typed there').toHaveValue('/srv/typed');
  await expect.soft(folder, 'with focus').toBeFocused();
  await expect.soft(atOnce(page), 'and shows the stored value in place of the refused 12').toHaveValue(stored);
});

test('#2794 a refused new name goes back to the stored one in the editor opened again', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { a, settings } = await editing(page);
  const dest = settings.getByRole('textbox', { name: 'SSH destination' });
  await dest.fill('renamed.example.com');
  await dest.press('Tab');
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { refuse: REFUSAL });
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await patch.fetched;
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await expect.soft(dest, 'the editor opened again shows the name being saved').toHaveValue('renamed.example.com');
  patch.release();
  await expect(page.locator(`#ho-${a}-form-err`), 'the refusal shows in the editor opened again').toHaveText(
    'renamed.example.com wasn’t saved: Refused for this test.',
  );
  await expect(dest, 'which shows the stored name, not the refused one').toHaveValue(A);
});

test('#2766 a refused save of a host another page removed meanwhile shows in a toast naming the host', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { a, settings } = await editing(page);
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { refuse: REFUSAL });
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await patch.fetched;
  app.store.emit('host', { id: a, removed: true });
  await synced(page, app);
  await expect(card(page, A), 'the host is gone from the tab').toBeHidden();
  patch.release();
  await expect(page.getByRole('alert').filter({ hasText: 'Refused for this test.' }), 'the refusal shows, naming its host').toContainText(`Couldn’t save ${A}`);
});

// The later save’s refusal is the one the editor on the page is about, so the earlier one’s must not take its place.
test('#2794 an earlier save’s refusal leaves a later save’s refusal in the editor, and shows in a toast', async ({ page }) => {
  allowPageError(page, /status of 409/, { times: 2 });
  const { a, settings } = await editing(page);
  const save = page.locator(`#ho-${a}-save`);
  let n = 0;
  const isPatch = (/** @type {import('@playwright/test').Request} */ r) => r.method() === 'PATCH';
  await page.route(`**/api/hosts/${a}`, (route) =>
    isPatch(route.request()) ? route.fulfill({ status: 409, json: { error: 'The later one.' } }) : route.fallback(),
  );
  const first = await holdAnswers(page, `**/api/hosts/${a}`, (r) => isPatch(r) && n++ === 0, { refuse: REFUSAL });
  await atOnce(page).fill('12');
  await save.click();
  await first.fetched;
  otherPageSets(a, 12);
  await synced(page, app);
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await atOnce(page).fill('9');
  await save.click();
  const error = page.locator(`#ho-${a}-form-err`);
  await expect(error).toHaveText('The later one.');
  first.release();
  await expect(page.getByRole('alert').filter({ hasText: `Couldn’t save ${A}` })).toContainText(
    'The earlier save, not your latest one: Refused for this test.',
  );
  await expect(error, 'the editor still says the 9 wasn’t saved').toHaveText('The later one.');
  await expect(atOnce(page)).toHaveValue('9');
});

// Save waits with aria-disabled, which stops no press by itself.
test('#2794 a held Save pressed again, by pointer or key, sends nothing more', async ({ page }) => {
  const { a } = await editing(page);
  const save = page.locator(`#ho-${a}-save`);
  let patches = 0;
  page.on('request', (r) => {
    if (r.method() === 'PATCH') patches++;
  });
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH');
  await atOnce(page).fill('12');
  await save.click();
  await patch.fetched;
  await expect(save, 'focus stays on Save').toBeFocused();
  await save.dispatchEvent('click');
  await save.press('Enter');
  await save.press('Space');
  await frames(page);
  patch.release();
  await expect(atOnce(page), 'the one save closes the editor').toBeHidden();
  expect(patches, 'one save, one request').toBe(1);
});

// An answer moves focus from anywhere in the editor it was sent from, not only from its Save.
for (const [what, to, refuse] of /** @type {const} */ ([
  ['refused', 'save', REFUSAL],
  ['accepted', 'edit', undefined],
]))
  for (const from of ['helpersAtOnce', 'cancel'])
    test(`#2794 a host’s save ${what} while focus is on the editor’s ${from} moves focus to ${to}`, async ({ page }) => {
      allowPageError(page, /status of 409/);
      const { a } = await editing(page);
      const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { refuse });
      await atOnce(page).fill('12');
      await page.locator(`#ho-${a}-save`).click();
      await patch.fetched;
      await page.locator(`#ho-${a}-${from}`).focus();
      patch.release();
      if (refuse) await expect(page.locator(`#ho-${a}-form-err`)).toHaveText('Refused for this test.');
      await expect(page.locator(`#ho-${a}-${to}`)).toBeFocused();
    });

// A refusal’s message says what happened and its next step what to do, so the editor’s line shows both.
test('#2794 a host’s save refused shows the refusal’s next step in its editor', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { a, settings } = await editing(page);
  const refuse = { status: 409, json: { error: 'Refused for this test.', next: 'Try again once the test lets it.' } };
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { refuse });
  await atOnce(page).fill('12');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await patch.fetched;
  patch.release();
  await expect(page.locator(`#ho-${a}-form-err`)).toHaveText('Refused for this test. Try again once the test lets it.');
});
