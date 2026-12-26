// What a Settings form says when another page stored something else in a field (#2794), as the person directing the
// room amended the rule: only what the person can act on. A field they didn’t touch isn’t sent, so nothing of theirs is
// at stake and the form says nothing. A field they changed shows the other page’s value beside it, with Use theirs,
// which puts that value in the field so Save leaves it as stored.

import { expect, test } from '@playwright/test';
import { audit, startHosts } from './hosts.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { forms, typedBy, writesOf } from './settings-forms.mjs';

/** @type {any} */
let app;
/** @type {any} */
let fake;
/** @type {ReturnType<typeof forms>} */
let F;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('settings-other-page-2794'));
  F = forms(app, fake);
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const ANOTHER = /another page/i;

for (const name of /** @type {const} */ (['profile', 'persona', 'room', 'project', 'host'])) {
  test(`#2794 ${name}: another page’s change to a field the person didn’t touch raises no notice`, async ({ page }) => {
    const form = F[name];
    const ctx = await form.setup(page);
    const s = await form.open(page, ctx);
    for (const f of form.fields) form.theirs(f, typedBy(name, f, 'B'), ctx);
    await synced(page, app);
    await expect(form.input(s, form.fields[0], ctx), 'the field keeps what it showed').not.toHaveValue(typedBy(name, form.fields[0], 'B'));
    await expect(s).not.toContainText(ANOTHER);
  });

  test(`#2794 ${name}: a field the person changed shows the other page’s value, and Use theirs takes it`, async ({ page }) => {
    const form = F[name];
    const ctx = await form.setup(page);
    const s = await form.open(page, ctx);
    const f = form.fields[0];
    const input = form.input(s, f, ctx);
    await input.fill(typedBy(name, f, 'A'));
    form.theirs(f, typedBy(name, f, 'B'), ctx);
    await synced(page, app);
    await expect(s, 'the form names the other page’s value').toContainText(ANOTHER);
    await expect(s).toContainText(typedBy(name, f, 'B'));
    await expect(input, 'the field keeps what the person typed').toHaveValue(typedBy(name, f, 'A'));
    await audit(page, `${name}’s notice`);
    const sent = writesOf(page);
    await s.getByRole('button', { name: /^Use theirs/ }).click();
    await expect(input, 'Use theirs puts it in the field').toHaveValue(typedBy(name, f, 'B'));
    await expect(s, 'and the notice goes').not.toContainText(ANOTHER);
    await form.save(s);
    if (name === 'profile') await expect(page.getByRole('status').filter({ hasText: 'Nothing to save' })).toBeVisible();
    else await expect(input, 'Save with nothing changed closes the form').toBeHidden();
    expect(sent, 'nothing is sent').toEqual([]);
    expect(form.stored(f, ctx)).toBe(typedBy(name, f, 'B'));
  });
}
