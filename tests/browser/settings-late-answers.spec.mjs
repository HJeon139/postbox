// A save’s answer that arrives late changes nothing it shouldn’t (#2725). Every event that can reach the page between a
// host’s Save and its answer has a test: a change to the host, a rename, a project folder change and a `load` here, and
// a delete in helpers-at-once-live.spec.mjs. An Appearance save answered after you’ve moved to Backends doesn’t replace
// the field you’re typing in there, and a settings answer the stream has passed doesn’t put the older value back.

import { expect, test } from '@playwright/test';
import { holdEvent, holdStreamEvents } from './hold-threads.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { failOnPageErrors, frames, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('settings-late-answers'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const NAME = 'build.example.com';
const RENAMED = 'renamed.example.com';
const LABEL = 'Temporary agents at work at once';

/**
 * Holds the answer of each request `held` picks until release(), after the server has handled it. fetched resolves
 * once the first one has been handled.
 * @param {import('@playwright/test').Page} page @param {string} url
 * @param {(request: import('@playwright/test').Request) => boolean} held
 */
async function holdAnswers(page, url, held) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => {
    release = () => r(undefined);
  });
  /** @type {() => void} */
  let markFetched = () => {};
  const fetched = new Promise((r) => {
    markFetched = () => r(undefined);
  });
  await page.route(url, async (route) => {
    if (!held(route.request())) return route.continue();
    const response = await route.fetch();
    markFetched();
    await gate;
    await route.fulfill({ response });
  });
  return { release, fetched };
}

/** The host or project as the page holds it. @param {import('@playwright/test').Page} page @param {'hosts' | 'projects'} kind @param {string} id */
const onPage = (page, kind, id) => page.evaluate(([kind, id]) => import('/app/js/client.mjs').then((m) => m.S()[kind][id]), [kind, id]);

/**
 * Opens the host’s editor, sets its field to 12, and saves, holding back the answer of the request `held` picks until
 * `between` has run and the page has heard what it did. Returns the host’s id once the editor has closed.
 * @param {import('@playwright/test').Page} page
 * @param {{ url: string, held: (request: import('@playwright/test').Request) => boolean, edit?: (id: string) => Promise<void>, between: (id: string) => Promise<void> }} o
 */
async function saveWithLateAnswer(page, { url, held, edit, between }) {
  const id = freshHost(app, fake, NAME);
  fake.set(id, { state: 'disconnected' });
  await holdStreamEvents(page);
  const settings = await openHosts(page, app);
  await page.getByRole('button', { name: `Edit settings for ${NAME}` }).click();
  const there = card(page, NAME).getByRole('spinbutton', { name: LABEL, exact: true });
  await there.fill('12');
  await there.press('Tab');
  await edit?.(id);
  const answer = await holdAnswers(page, url, held);
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await answer.fetched;
  await between(id);
  await synced(page, app);
  answer.release();
  await expect(there, 'the editor closes after Save').toBeHidden();
  return id;
}

const hostPatch = { url: '**/api/hosts/*', held: (/** @type {import('@playwright/test').Request} */ r) => r.method() === 'PATCH' };

/** Another page’s change to the host, saved after this page’s. @param {string} id @param {Record<string, any>} change */
const laterHost = (id, change) => {
  const host = app.store.state.hosts[id];
  app.store.emit('host', { ...host, ...change, settings: { ...host.settings, ...change.settings } });
};

test('#2725 a later change to the host that lands before the Save answer isn’t undone on the page', async ({ page }) => {
  const id = await saveWithLateAnswer(page, { ...hostPatch, between: async (id) => laterHost(id, { settings: { helpersAtOnce: 16 } }) });
  expect.soft((await onPage(page, 'hosts', id)).settings.helpersAtOnce, 'the page keeps the later 16, as the server has it').toBe(16);
  await page.getByRole('button', { name: `Edit settings for ${NAME}` }).click();
  await expect(card(page, NAME).getByRole('spinbutton', { name: LABEL, exact: true }), 'and the editor opens with it').toHaveValue('16');
});

test('#2725 a rename that lands before the Save answer isn’t undone on the page', async ({ page }) => {
  const id = await saveWithLateAnswer(page, { ...hostPatch, between: async (id) => laterHost(id, { name: RENAMED }) });
  expect.soft((await onPage(page, 'hosts', id)).name, 'the page keeps the later name').toBe(RENAMED);
  await expect(card(page, RENAMED), 'and the list shows it').toBeVisible();
  await expect(card(page, NAME), 'not the old one').toHaveCount(0);
});

test('#2725 a page load that lands before the Save answer isn’t undone on the page', async ({ page }) => {
  const id = await saveWithLateAnswer(page, {
    ...hostPatch,
    between: async (id) => {
      // Only the load brings the later 16: the stream’s host events wait, so the page catches up as after a reconnect.
      await holdEvent(page, 'host');
      laterHost(id, { settings: { helpersAtOnce: 16 } });
      await page.evaluate(() => import('/app/js/client.mjs').then((m) => m.load()));
    },
  });
  expect.soft((await onPage(page, 'hosts', id)).settings.helpersAtOnce, 'the page keeps the 16 it loaded').toBe(16);
});

test('#2725 a project folder change that lands before the folder’s Save answer isn’t undone on the page', async ({ page }) => {
  const pid = Object.keys(app.store.state.projects)[0];
  const id = await saveWithLateAnswer(page, {
    url: '**/api/projects/*/hosts/*/folder',
    held: (r) => r.method() === 'PUT',
    edit: async (id) => {
      await page.locator(`#ho-${id}-pf-${pid}`).fill('/srv/mine');
      await page.locator(`#ho-${id}-pf-${pid}`).press('Tab');
    },
    between: async (id) => {
      // Another page sets the folder after this page’s save, and that event reaches this page first.
      const project = app.store.state.projects[pid];
      app.store.emit('project', { ...project, hostFolders: { ...project.hostFolders, [id]: '/srv/theirs' } });
    },
  });
  expect.soft((await onPage(page, 'projects', pid)).hostFolders?.[id], 'the page keeps the later folder').toBe('/srv/theirs');
  await page.getByRole('button', { name: `Edit settings for ${NAME}` }).click();
  await expect(page.locator(`#ho-${id}-pf-${pid}`), 'and the editor opens with it').toHaveValue('/srv/theirs');
});

test('#2725 an Appearance save answered after moving to Backends doesn’t replace the field being typed in', async ({ page }) => {
  app.store.emit('settings', { helpersAtOnce: undefined, theme: 'system' });
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('appearance')));
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const answer = await holdAnswers(page, '**/api/settings', (r) => r.method() === 'PUT' && 'theme' in r.postDataJSON());
  await settings.getByRole('radio', { name: 'Dark' }).click();
  await answer.fetched;

  await settings.getByRole('tab', { name: 'Backends' }).click();
  const here = settings.getByRole('spinbutton', { name: LABEL });
  await here.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('1');
  answer.release();
  await synced(page, app);
  await frames(page);
  await expect.soft(here, 'the typed 1 is still in the field').toHaveValue('1');
  await page.keyboard.type('2');
  await here.press('Tab');
  await expect.poll(() => app.store.state.settings.helpersAtOnce, { message: '12 is saved, as typed' }).toBe(12);
  await expect(here).toHaveValue('12');
  app.store.emit('settings', { theme: 'system' });
});

test('#2725 a save’s answer that arrives after a later settings event doesn’t put the older value back', async ({ page }) => {
  app.store.emit('settings', { helpersAtOnce: undefined });
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('connect')));
  const here = page.getByRole('dialog', { name: 'Settings' }).getByRole('spinbutton', { name: LABEL });
  const answer = await holdAnswers(page, '**/api/settings', (r) => r.method() === 'PUT');
  await here.fill('8');
  await here.press('Tab');
  await answer.fetched;
  // Another page saves 16 after this page’s 8, and that event reaches this page before the answer for 8 does.
  app.store.emit('settings', { helpersAtOnce: 16 });
  await synced(page, app);
  answer.release();
  await frames(page);
  await frames(page);
  expect.soft(await page.evaluate(() => import('/app/js/client.mjs').then((m) => m.S().settings.helpersAtOnce)), 'the page keeps the later 16').toBe(16);
  await expect(here, 'and the field shows it').toHaveValue('16');
});
