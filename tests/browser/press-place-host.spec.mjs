// A host turn’s card: Dismiss pressed twice doesn’t resume the turn (#2102’s review; the card’s Dismiss came in #2089).
// Dismiss goes when it’s pressed, and Resume takes its place under the pointer: the second press of a double click
// landed on it, and the turn resumed. On the seeded room of tests/browser/remote-turns.mjs.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { posts, twiceAtOnePoint } from './press-place.mjs';
import { startRemoteTurns } from './remote-turns.mjs';

/** @type {Awaited<ReturnType<typeof startRemoteTurns>>} */
let s;
test.beforeAll(async () => {
  s = await startRemoteTurns('press-place-host');
});
test.afterAll(async () => s?.app.stop());
failOnPageErrors(test);

for (const which of /** @type {const} */ (['interrupted', 'signin']))
  test(`#2102 Dismiss pressed twice on a host card (${which}) dismisses it and resumes nothing`, async ({ page }) => {
    await page.goto(`${s.app.origin}/#/t/${s.room.id}`);
    await synced(page, s.app);
    const card = page.locator(`[data-key="${s.items[which].id}"]`).getByRole('alert');
    await expect(card.getByRole('button', { name: /^Resume / })).toBeVisible();
    const resumes = posts(page, /\/sessions\/[^/]+\/resume$/);
    const dismisses = posts(page, /\/items\/[^/]+\/dismiss$/);
    const pressed = await twiceAtOnePoint(page, card.getByRole('button', { name: 'Dismiss' }));
    expect(pressed.second, 'the second press was on Resume').toMatch(/^Resume /);
    await synced(page, s.app);
    expect(dismisses(), 'dismissed once').toBe(1);
    expect(resumes(), 'nothing resumed').toBe(0);
  });
