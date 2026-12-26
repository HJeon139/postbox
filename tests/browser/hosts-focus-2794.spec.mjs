// Where a host’s save answer leaves focus when the person has gone on to another host’s editor, in a second Settings
// sheet opened over the first (#2794). The answer moves focus only from the editor it was sent from, never from
// another host’s.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, frames } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-focus-2794'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const A = 'alpha.example.com';
const B = 'beta.example.com';
const LABEL = 'Temporary agents at work at once';
const REFUSAL = { status: 409, json: { error: 'Refused for this test.' } };

for (const [what, refuse] of /** @type {const} */ ([
  ['refused', true],
  ['accepted', false],
]))
  test(`#2794 a host’s save ${what} while focus is in another host’s editor leaves focus there`, async ({ page }) => {
    allowPageError(page, /status of 409/);
    const a = freshHost(app, fake, A);
    const b = app.rt.addHost({ name: B }).id;
    fake.set(a, { state: 'disconnected' });
    fake.set(b, { state: 'disconnected' });
    const sheets = page.getByRole('dialog', { name: 'Settings' });
    const lower = await openHosts(page, app);
    await lower.getByRole('option').filter({ hasText: A }).click();
    await lower.getByRole('button', { name: `Edit settings for ${A}` }).click();
    await card(page, A).getByRole('spinbutton', { name: LABEL, exact: true }).fill('12');
    const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', refuse ? { refuse: REFUSAL } : {});
    await lower.getByRole('button', { name: 'Save', exact: true }).click();
    await patch.fetched;
    await page.keyboard.press('ControlOrMeta+k');
    await page.locator('.dialog.palette input').fill('Settings');
    await page.keyboard.press('Enter');
    await expect(sheets, 'a second Settings sheet opens over the first').toHaveCount(2);
    const upper = sheets.nth(1);
    await upper.getByRole('tab', { name: 'Hosts' }).click();
    await upper.getByRole('option').filter({ hasText: B }).click();
    await upper.getByRole('button', { name: `Edit settings for ${B}` }).click();
    const other = upper.locator(`#ho-${b}-helpersAtOnce`);
    await other.focus();
    await expect(other, 'focus is in the other host’s editor').toBeFocused();
    patch.release();
    if (refuse) await expect(lower.locator(`#ho-${a}-form-err`), 'the refusal shows in the editor it was sent from').toHaveText('Refused for this test.');
    else await expect(page.getByRole('status').filter({ hasText: `Saved ${A}` }), 'the save is answered').toBeVisible();
    await frames(page);
    await expect(other, 'focus stays in the other host’s editor').toBeFocused();
  });
