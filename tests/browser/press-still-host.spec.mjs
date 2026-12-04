// A host turn’s card: Dismiss pressed twice doesn’t resume the turn (#2102’s review; the card’s Dismiss came in #2089).
// Dismiss goes when it’s pressed, and Resume took its place under the pointer: the second press of a double click
// landed on it, and the turn resumed. Dismiss’s place now stays empty while the pointer rests there (press-still.mjs). On the seeded room of tests/browser/remote-turns.mjs.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { posts, twiceAtOnePoint } from './press-twice.mjs';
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
    const dismissed = () => expect(card.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
    const pressed = await twiceAtOnePoint(page, card.getByRole('button', { name: 'Dismiss' }), dismissed);
    expect(pressed.second, 'nothing to press where Dismiss was, while the pointer rests there').toBeNull();
    await synced(page, s.app);
    expect(dismisses(), 'dismissed once').toBe(1);
    expect(resumes(), 'nothing resumed').toBe(0);
    // Resume is where it was, and takes its place by the card’s edge once the pointer has left the card.
    // By its item: dismissed, the card is no alert any more.
    const resume = page.locator(`[data-key="${s.items[which].id}"]`).getByRole('button', { name: /^Resume / });
    const x = (await resume.boundingBox())?.x ?? 0;
    expect(x, 'Resume hasn’t come under the pointer').toBeLessThan(pressed.at[0] - 20);
    await page.mouse.move(5, 5);
    await expect.poll(async () => (await resume.boundingBox())?.x ?? 0, { message: 'Resume moves up once the pointer is away' }).toBeGreaterThan(x);
  });
