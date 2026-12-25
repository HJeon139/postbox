// At 375 and 700 px, under the narrow window’s own padding rule, the newest message holds still while following as
// the working row below it goes (#712a). The held room was bottom padding then, which that rule dropped, and the
// message moved 47 px; since #1150 it’s the transcript’s bottom margin (app/js/view-state.mjs, keepRoom).

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

test.use({ colorScheme: 'light' });

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('view-held-narrow');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

const LINE = (n) => `Message ${n}. A line long enough to wrap twice in a narrow window, so the room is taller than the window.`;

for (const width of [375, 700])
  test(`at ${width} px, following, the newest message holds still as the working row below it goes`, async ({ page }) => {
    const { rt } = app;
    const project = Object.values(app.store.state.projects)[0];
    const t = rt.createThread({ projectId: project.id, title: `Held at ${width}`, personaIds: [arrange.persona(rt, 'critic').id] });
    const [critic] = arrange.sessionsIn(rt, t.id);
    for (let i = 1; i <= 30; i++) arrange.post(rt, t.id, { kind: 'user', text: LINE(i) });
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${app.origin}/#/t/${t.id}`);
    await synced(page, app);
    await settled(page);
    await expect(page.locator('#main.transcript')).toHaveAttribute('data-view-mode', 'following');
    arrange.setSession(rt, critic.id, { state: 'tool', currentStep: 'Searched the web', glimpse: 'Reading the first result.' });
    await expect(page.locator('.working .work-row')).toBeVisible();
    await settled(page);
    const newest = page.locator('#main.transcript > .item').last();
    const top = () => newest.evaluate((n) => Math.round(n.getBoundingClientRect().top));
    const before = await top();
    // The working row goes: the page would get shorter and pull the newest message down.
    arrange.setSession(rt, critic.id, { state: 'idle', currentStep: '', glimpse: '' });
    await expect(page.locator('.working .work-row')).toHaveCount(0);
    await settled(page);
    expect(await top(), 'the newest message stayed where it was').toBe(before);
  });
