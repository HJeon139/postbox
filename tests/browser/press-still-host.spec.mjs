// A host turn’s card: Dismiss pressed twice doesn’t resume the turn (#2102’s review; the card’s Dismiss came in #2089).
// Dismiss goes when it’s pressed, and Resume took its place under the pointer: the second press of a double click
// landed on it, and the turn resumed. Dismiss’s place now stays empty for as long as a double press takes (press-still.mjs). On the seeded room of tests/browser/remote-turns.mjs.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { controlAt, posts, pressAndWatch } from './press-twice.mjs';
import { startRemoteTurns } from './remote-turns.mjs';

/** @type {Awaited<ReturnType<typeof startRemoteTurns>>} */
let s;
test.beforeAll(async () => {
  s = await startRemoteTurns('press-still-host');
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
    const pressed = await pressAndWatch(page, card.getByRole('button', { name: 'Dismiss' }));
    await expect(page.locator(`[data-key="${s.items[which].id}"]`).getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
    const seen = await pressed.seen();
    expect(
      seen.filter((name) => name && name !== 'Dismiss'),
      'what a second press within the second would have landed on, other than Dismiss',
    ).toEqual([]);
    await synced(page, s.app);
    expect(dismisses(), 'dismissed once').toBe(1);
    expect(resumes(), 'nothing resumed').toBe(0);
    // The second has gone by: Resume takes the place by the card’s edge, where a press on it is meant.
    await expect.poll(() => controlAt(page, pressed.at), { message: 'Resume, once the hold is over' }).toMatch(/^Resume /);
  });
