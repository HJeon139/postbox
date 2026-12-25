// The person’s suggested next reply (#2604; designs/architecture/stand-in.md, “Suggesting the person’s next reply”): an
// empty composer shows it as its placeholder without growing, a click puts it in the box and Enter sends it, one that
// doesn’t fit the line isn’t shown, and the setting turns it off and on, at once.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('suggestions');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** A room where @builder asked something, and the suggestion for it. @param {string} title @param {string} text */
function room(title, text) {
  const persona = app.rt.createPersona({ handle: `b${Math.random().toString(36).slice(2, 7)}` });
  const t = app.rt.createThread({ projectId: Object.values(app.store.state.projects)[0].id, title, personaIds: [persona.id] });
  const [se] = arrange.sessionsIn(app.rt, t.id);
  const reply = arrange.post(app.rt, t.id, { kind: 'agent', sessionId: se.id, handle: se.handle, text: 'Postgres or SQLite?' });
  return { t, handle: se.handle, suggest: () => arrange.setThread(app.rt, t.id, { suggestion: { text, leafId: reply.id, at: Date.now() } }) };
}

test('an empty composer shows the suggestion without growing; a click puts it in the box and Enter sends it', async ({ page }) => {
  const r = room('Suggested', 'Go with SQLite.');
  await page.goto(`${app.origin}/#/t/${r.t.id}`);
  await synced(page, app);
  const box = page.locator('#composer-input');
  await settled(page);
  const before = await box.evaluate((el) => el.getBoundingClientRect().height);
  r.suggest();
  await expect(box).toHaveAttribute('placeholder', 'Go with SQLite.');
  await expect(box).toHaveAttribute('data-suggestion', 'Go with SQLite.');
  await settled(page);
  expect(await box.evaluate((el) => el.getBoundingClientRect().height)).toBe(before);
  await box.click();
  await expect(box).toHaveValue('Go with SQLite.');
  // Taken whole and selected: typing replaces it, never adds to it.
  await page.keyboard.type('Postgres, actually.');
  await expect(box).toHaveValue('Postgres, actually.');
  await box.fill('');
  await box.press('ArrowRight');
  await expect(box).toHaveValue('Go with SQLite.', { timeout: 5000 });
  await page.keyboard.press('Enter');
  await expect.poll(() => app.store.pending.items(r.t.id).some((/** @type {any} */ x) => x.kind === 'user' && x.text === 'Go with SQLite.')).toBe(true);
  await expect(box).not.toHaveAttribute('data-suggestion', /./);
});

test('typing first leaves the suggestion out; one too wide for the line isn’t shown; the setting turns it off', async ({ page }) => {
  const r = room('Typed first', 'Go with SQLite.');
  r.suggest();
  await page.goto(`${app.origin}/#/t/${r.t.id}`);
  await synced(page, app);
  const box = page.locator('#composer-input');
  await box.fill('My own words');
  await box.click();
  await expect(box).toHaveValue('My own words');

  await page.setViewportSize({ width: 420, height: 800 });
  const wide = room('Too wide', 'A much longer reply that would never fit on the line of a narrow box.');
  wide.suggest();
  await synced(page, app); // the page knows the new room before it’s opened
  await page.goto(`${app.origin}/#/t/${wide.t.id}`);
  await synced(page, app);
  await settled(page);
  // The page has heard the suggestion (synced), and this is the wide room’s composer: it shows its usual help.
  await expect(page.locator('#composer-input')).toHaveAttribute('placeholder', new RegExp(`^Message ${wide.handle}`));
  await expect(page.locator('#composer-input')).not.toHaveAttribute('data-suggestion', /./);
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto(`${app.origin}/#/t/${r.t.id}`);
  await synced(page, app);
  await page.locator('#composer-input').fill('');
  await expect(page.locator('#composer-input')).toHaveAttribute('data-suggestion', 'Go with SQLite.');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('tab', { name: 'Appearance' }).click();
  const on = dialog.getByRole('checkbox', { name: 'Suggest my next reply' });
  await expect(on).toHaveAttribute('aria-checked', 'true');
  await on.click();
  await expect.poll(() => app.store.state.settings.suggestions).toBe(false);
  // The suggestion already showing goes at once, with nothing else changed in the room, the sheet still open (a UAT
  // on 25 December 2026 saw it stay until a reload).
  await synced(page, app);
  await expect(page.locator('#composer-input')).toHaveAttribute('placeholder', new RegExp(`^Message ${r.handle}`));
  await expect(page.locator('#composer-input')).not.toHaveAttribute('data-suggestion', /./);
  await page.keyboard.press('Escape');
  r.suggest();
  await synced(page, app);
  await expect(page.locator('#composer-input')).toHaveAttribute('placeholder', new RegExp(`^Message ${r.handle}`));
  await expect(page.locator('#composer-input')).not.toHaveAttribute('data-suggestion', /./);
  // And turned on again, it comes back, still with nothing else changed.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await dialog.getByRole('tab', { name: 'Appearance' }).click();
  await on.click();
  await expect.poll(() => app.store.state.settings.suggestions).toBe(true);
  await expect(page.locator('#composer-input')).toHaveAttribute('data-suggestion', 'Go with SQLite.');
});
