// Settings’ “Temporary agents at work at once” and the host editor’s fields stay steady when a save answers before its
// stream event or when live events arrive mid-typing (#2725). Without the fix, a held settings event lets the first
// save’s repaint replace the field with stale state (turning a typed 0 into 40), and live host/persona/project events
// tear down and recreate the host editor’s inputs while typing.

import { expect, test } from '@playwright/test';
import { heldEventCount, holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, frames, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('helpers-at-once-live'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const NAME = 'build.example.com';
const LABEL = 'Temporary agents at work at once';
const REFUSAL = 'Temporary agents at work at once is a whole number, 1 to 64. Nothing was saved.';

/**
 * Opens Settings at the Backends tab and returns the dialog and the “Temporary agents at work at once” field.
 * @param {import('@playwright/test').Page} page
 */
async function openBackends(page) {
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('connect')));
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings.getByRole('tab', { name: 'Backends' })).toHaveAttribute('aria-selected', 'true');
  return { settings, here: settings.getByRole('spinbutton', { name: LABEL }) };
}

test('#2725 typing a second value while the settings event is held back doesn’t save a value nobody typed', async ({ page }) => {
  app.store.emit('settings', { helpersAtOnce: undefined });
  await holdStreamEvents(page);
  const { here } = await openBackends(page);
  await expect(here).toHaveValue('4');

  // Hold both the stream’s settings event and the first PUT response so the person starts typing 0 as PUT answers.
  await holdEvent(page, 'settings');
  /** @type {() => void} */
  let releasePut = () => {};
  const putGate = new Promise((r) => {
    releasePut = () => r(undefined);
  });
  let gated = false;
  await page.route('**/api/settings', async (route) => {
    if (gated || route.request().method() !== 'PUT') return route.continue();
    gated = true;
    const response = await route.fetch();
    await putGate;
    await route.fulfill({ response });
  });

  await here.fill('8');
  await here.press('Tab');
  await expect.poll(() => app.store.state.settings.helpersAtOnce, { message: 'first save stored 8' }).toBe(8);
  await expect.poll(() => heldEventCount(page, 'settings'), { message: 'settings event is held back' }).toBe(1);

  await here.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  releasePut();
  await frames(page);
  await expect.soft(here, 'the answer for 8 doesn’t fill the field being typed in').toHaveValue('');

  allowPageError(page, /status of 422/);
  await page.keyboard.type('0');
  await here.press('Tab');
  await expect.soft(here, '0 is refused visibly under the field, not turned into 40').toHaveAccessibleErrorMessage(REFUSAL);
  expect.soft(app.store.state.settings.helpersAtOnce, '8 remains saved, never 40').toBe(8);

  await releaseEvent(page, 'settings');
  await synced(page, app);
  await expect.soft(here, 'the late settings event for 8 doesn’t wipe out the refusal').toHaveAccessibleErrorMessage(REFUSAL);
  expect.soft(app.store.state.settings.helpersAtOnce, '8 is still saved after the late event lands').toBe(8);
});

test('#2725 after a save with the settings event held back, the field shows what was saved and follows live events only when unfocused', async ({ page }) => {
  app.store.emit('settings', { helpersAtOnce: undefined });
  await holdStreamEvents(page);
  const { here } = await openBackends(page);
  await expect(here).toHaveValue('4');

  await holdEvent(page, 'settings');
  const putDone = page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'PUT');
  await here.fill('8');
  await here.press('Tab');
  await putDone;
  await expect.poll(() => heldEventCount(page, 'settings'), { message: 'settings event is held back' }).toBe(1);
  await frames(page);
  await expect.soft(here, 'after save, the field shows 8 from the response, not stale 4').toHaveValue('8');

  await releaseEvent(page, 'settings');
  await synced(page, app);

  // While focused and typing, an incoming settings event must not replace or reset the input.
  await here.click();
  await page.evaluate(() => {
    /** @type {any} */ (window).__atOnceEl = document.activeElement;
  });
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('1');
  app.store.emit('settings', { helpersAtOnce: 32 });
  await synced(page, app);
  expect.soft(await page.evaluate(() => /** @type {any} */ (window).__atOnceEl === document.activeElement), 'same input node while typing').toBe(true);
  await expect.soft(here, 'incoming settings event does not clobber focused input').toHaveValue('1');

  await page.keyboard.type('2');
  await here.press('Tab');
  await expect.poll(() => app.store.state.settings.helpersAtOnce, { message: 'finishing the edit saves 12' }).toBe(12);
  await expect.soft(here, 'the saved value shows').toHaveValue('12');

  // When unfocused, an incoming settings event updates the field.
  app.store.emit('settings', { helpersAtOnce: 16 });
  await synced(page, app);
  await expect.soft(here, 'incoming settings event updates the field when unfocused').toHaveValue('16');
});

test('#2725 focusing the field without typing while another tab saves, then leaving it, shows what’s saved', async ({ page }) => {
  app.store.emit('settings', { helpersAtOnce: undefined });
  const { here } = await openBackends(page);
  await expect(here).toHaveValue('4');
  await here.focus();
  app.store.emit('settings', { helpersAtOnce: 10 });
  await synced(page, app);
  await expect.soft(here, 'does not jump while focused').toHaveValue('4');
  await here.press('Tab');
  await expect(here, 'leaving without typing catches up to 10').toHaveValue('10');
});

test('#2725 live events don’t replace or reset a host’s field while typing, and reopening after Save shows what was saved', async ({ page }) => {
  const id = freshHost(app, fake, NAME);
  fake.set(id, { state: 'disconnected' });
  await holdStreamEvents(page);
  const settings = await openHosts(page, app);

  await page.getByRole('button', { name: `Edit settings for ${NAME}` }).click();
  const c = card(page, NAME);
  const there = c.getByRole('spinbutton', { name: LABEL, exact: true });
  await expect(there).toHaveValue('4');

  await there.click();
  await page.evaluate(() => {
    /** @type {any} */ (window).__hostAtOnceEl = document.activeElement;
  });
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('1');

  // Live host, persona and project events while typing must not tear down or reset the focused input.
  app.store.emit('host', { ...app.store.state.hosts[id] });
  app.rt.createPersona({ handle: 'live-check-agent' });
  const project = Object.values(app.store.state.projects)[0];
  app.store.emit('project', { ...project });
  await synced(page, app);
  expect.soft(await page.evaluate(() => /** @type {any} */ (window).__hostAtOnceEl === document.activeElement), 'same host input node while typing').toBe(true);
  await expect.soft(there, 'live events do not reset the focused host input').toHaveValue('1');

  await page.keyboard.type('2');
  await there.press('Tab');
  await holdEvent(page, 'host');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(there, 'editor closes after Save').toBeHidden();
  await expect.poll(() => app.store.state.hosts[id].settings.helpersAtOnce, { message: 'Save stored 12 on the host' }).toBe(12);

  await page.getByRole('button', { name: `Edit settings for ${NAME}` }).click();
  await expect.soft(c.getByRole('spinbutton', { name: LABEL, exact: true }), 'reopening before the host event lands shows 12, not stale 4').toHaveValue('12');
  await releaseEvent(page, 'host');
  await synced(page, app);
  await expect.soft(c.getByRole('spinbutton', { name: LABEL, exact: true }), 'late host event keeps 12').toHaveValue('12');
});

test('#2725 a delete that lands before the Save answer doesn’t bring the host back', async ({ page }) => {
  const id = freshHost(app, fake, NAME);
  fake.set(id, { state: 'disconnected' });
  const settings = await openHosts(page, app);

  await page.getByRole('button', { name: `Edit settings for ${NAME}` }).click();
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
  await page.route('**/api/hosts/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const response = await route.fetch();
    markFetched();
    await gate;
    await route.fulfill({ response });
  });

  // A change to save: with none, Save sends nothing (#2794).
  await settings.getByRole('spinbutton', { name: LABEL, exact: true }).fill('12');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await fetched;
  app.store.emit('host', { id, removed: true });
  await synced(page, app);
  release();

  await expect.poll(() => page.evaluate(() => import('/app/js/client.mjs').then((m) => Object.keys(m.S().hosts)))).toEqual([]);
  await expect(settings.getByText(NAME)).toHaveCount(0);
});

test('#2725 single keystroke survives reload, clearing is refused, and Appearance saves with settings held back', async ({ page }) => {
  app.store.emit('settings', { helpersAtOnce: undefined, theme: 'system', suggestions: true });
  await holdStreamEvents(page);
  const { settings, here } = await openBackends(page);

  await here.fill('6');
  await here.press('Tab');
  await expect.poll(() => app.store.state.settings.helpersAtOnce, { message: 'single edit saves 6' }).toBe(6);

  // Reloading preserves the saved value.
  await page.reload();
  await synced(page, app);
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('connect')));
  const reloaded = settings.getByRole('spinbutton', { name: LABEL });
  await expect.soft(reloaded, 'reload keeps 6').toHaveValue('6');

  // Clearing the field is refused visibly under the field, leaving 6 saved.
  allowPageError(page, /status of 422/);
  await reloaded.fill('');
  await reloaded.press('Tab');
  await expect.soft(reloaded, 'clearing is refused under the field').toHaveAccessibleErrorMessage(REFUSAL);
  expect.soft(app.store.state.settings.helpersAtOnce, '6 stays saved after clearing').toBe(6);

  // Appearance controls also reflect the server’s response even while the settings event is held back.
  await settings.getByRole('tab', { name: 'Appearance' }).click();
  await holdEvent(page, 'settings');
  const dark = settings.getByRole('radio', { name: 'Dark' });
  const putTheme = page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'PUT');
  await dark.click();
  await putTheme;
  await frames(page);
  await expect.soft(dark, 'Dark stays checked before the settings event lands').toHaveAttribute('aria-checked', 'true');

  const suggest = settings.getByRole('checkbox', { name: 'Suggest my next reply' });
  const putSuggest = page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'PUT');
  await suggest.click();
  await putSuggest;
  await frames(page);
  await expect.soft(suggest, 'Suggest my next reply stays unchecked before the settings event lands').toHaveAttribute('aria-checked', 'false');

  await releaseEvent(page, 'settings');
  await synced(page, app);
  // Restore defaults for any later test.
  app.store.emit('settings', { theme: 'system', suggestions: true });
});
