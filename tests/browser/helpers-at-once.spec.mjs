// How many temporary agents start at once (#2576): this computer sets its number in Settings › Backends, and a host in
// its own settings, each 1 to 64 and 4 by default. A number out of range is refused and saves nothing. At 1280 and
// 375 px, with axe.

import { expect, test } from '@playwright/test';
import { audit, card, freshHost, openHosts, SIZES, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('helpers-at-once'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const NAME = 'build.example.com';
const LABEL = 'Temporary agents at work at once';

for (const { width, use } of SIZES)
  test.describe(`at ${width} px`, () => {
    test.use(use);

    test('#2576 this computer and a host each set how many temporary agents start at once', async ({ page }) => {
      app.store.emit('settings', { helpersAtOnce: undefined });
      const id = freshHost(app, fake, NAME);
      fake.set(id, { state: 'disconnected' });
      const settings = await openHosts(page, app);

      await test.step('this computer, in Backends', async () => {
        await settings.getByRole('tab', { name: 'Backends' }).click();
        const here = settings.getByRole('spinbutton', { name: LABEL });
        await expect(here, 'it shows 4 until it’s set').toHaveValue('4');
        await expect.soft(here).toHaveAccessibleDescription(/On this computer, across every room: 1 to 64\./);
        await here.fill('8');
        await here.press('Tab');
        await expect.poll(() => app.store.state.settings.helpersAtOnce, { message: 'leaving the field saves it' }).toBe(8);
        allowPageError(page, /status of 422/); // the refusal below, which the browser logs
        await here.fill('0');
        await here.press('Tab');
        await expect
          .soft(here, 'one out of range is refused, under the field')
          .toHaveAccessibleErrorMessage('Temporary agents at work at once is a whole number, 1 to 64. Nothing was saved.');
        expect.soft(app.store.state.settings.helpersAtOnce, 'and nothing is saved').toBe(8);
        await audit(page, 'Backends with the number of temporary agents');
      });

      await test.step('a host, in its settings', async () => {
        await settings.getByRole('tab', { name: 'Hosts' }).click();
        await page.getByRole('button', { name: `Edit settings for ${NAME}` }).click();
        const c = card(page, NAME);
        const there = c.getByRole('spinbutton', { name: LABEL, exact: true });
        await expect(there, 'a host has its own 4').toHaveValue('4');
        await there.fill('65');
        await there.press('Tab');
        await expect.soft(there, 'out of range, it says the range').toHaveAccessibleErrorMessage(`${LABEL} must be 1 to 64.`);
        await there.fill('2');
        await there.press('Tab');
        await settings.getByRole('button', { name: 'Save', exact: true }).click();
        await expect.poll(() => app.store.state.hosts[id].settings.helpersAtOnce, { message: 'Save stores the host’s own' }).toBe(2);
        expect.soft(app.store.state.settings.helpersAtOnce, 'this computer’s is unchanged').toBe(8);
        await audit(page, 'a host’s settings with the number of temporary agents');
      });
    });
  });
