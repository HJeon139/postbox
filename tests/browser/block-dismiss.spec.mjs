// Dismiss is in the header of a block that asks, never near the button that sends the answer (the owner, 13 December
// 2026), and no other button of the header comes under the pointer when it goes.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('block-dismiss');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const REVIEW = { type: 'review', title: 'storage-plan.md', format: 'markdown', content: '# Plan\n\nOne.' };
const KINDS = {
  choice: { block: { type: 'choice', title: 'Pick one', prompt: 'Which now?', options: [{ id: 'a', label: 'A' }] }, foot: ['Send choice'] },
  form: { block: { type: 'form', title: 'A form', fields: [{ id: 'name', kind: 'text', label: 'Name' }] }, foot: ['Send form'] },
  confirm: { block: { type: 'confirm', title: 'Delete it', statement: 'Delete both.', confirmLabel: 'Delete it' }, foot: ['Delete it', 'Cancel'] },
  review: { block: REVIEW, foot: ['Comment', 'Approve', 'Request changes', 'Submit review'] },
};

/** A conversation whose agent shows the block, open in the page. */
async function asked(page, title, /** @type {any} */ parts) {
  const { rt } = app;
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title, personaIds: [arrange.persona(rt, 'librarian').id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  const tools = rt.toolsFor(se.id);
  const block = { id: 'asked', version: 1, fallback: 'x', ...parts };
  const shown = tools.show_block({ block });
  expect(shown.ok, shown.message).toBe(true);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const item = () => rt.store.items(t.id).find((/** @type {any} */ i) => i.kind === 'block');
  const on = page.locator(`[data-block-item="${item().id}"]`);
  return {
    on,
    item,
    thread: t.id,
    dismiss: on.getByRole('button', { name: 'Dismiss', exact: true }),
    update: (to) => tools.update_block({ block: { ...block, ...to } }),
  };
}

for (const width of [375, 1440])
  for (const [kind, { block, foot }] of Object.entries(KINDS))
    test(`a ${kind} has Dismiss in its header and only its answer at the bottom (${width} px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const { on, item, dismiss } = await asked(page, `Dismiss ${kind} ${width}`, block);
      await expect(on.locator('.block-head .dismiss')).toBeVisible();
      await expect(on.locator('.block-foot button')).toHaveText(foot);
      const fits = await on.evaluate((b) => {
        const head = /** @type {HTMLElement} */ (b.querySelector('.block-head'));
        return head.scrollWidth <= head.clientWidth;
      });
      expect(fits, 'the header holds it').toBe(true);
      await dismiss.click();
      await expect(on.locator('.closed-note')).toContainText('Dismissed by you');
      expect(item().closed?.by).toBe('person');
    });

test('a double press on a review’s Dismiss presses nothing else in the header, and its place closes up once the pointer moves', async ({ page }) => {
  const { on, dismiss } = await asked(page, 'Double press', REVIEW);
  const full = on.locator('.rv-full-btn');
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await dismiss.boundingBox());
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const menu = await on.locator('.rv-revision').boundingBox();
  await page.mouse.click(x, y);
  await expect(dismiss).toHaveCount(0);
  expect(await on.locator('.rv-revision').boundingBox(), 'nothing moved').toEqual(menu);
  await page.mouse.click(x, y);
  await expect(full).toHaveAttribute('aria-label', 'Full screen');
  await page.mouse.move(x, y + 300);
  await expect(on.locator('.press-still')).toHaveCount(0);
});

test('on an older revision of a review Dismiss is dimmed, and the revision menu stays where it is', async ({ page }) => {
  const r = await asked(page, 'Older', REVIEW);
  expect((await r.update({ content: '# Plan\n\nTwo.' })).ok).toBe(true);
  await synced(page, app);
  const menu = r.on.locator('.rv-revision');
  await expect(menu).toContainText('Revision 2');
  await expect(r.dismiss).toBeEnabled();
  const was = await r.dismiss.boundingBox();
  await menu.click();
  await page.getByRole('menuitem', { name: /^Revision 1\b/ }).click();
  await expect(r.on.getByRole('button', { name: 'Back to revision 2' })).toBeVisible();
  await expect(r.dismiss).toBeDisabled();
  expect((await r.dismiss.boundingBox())?.x).toBe(was?.x);
});

test('leaving a review’s full screen from the corner lands on its own button, and a refused Dismiss says why in the header', async ({ page }) => {
  allowPageError(page, /status of 500/);
  const { on, dismiss, item } = await asked(page, 'Full', REVIEW);
  await on.locator('.rv-full-btn').click();
  await expect(on.locator('.rv-box.rv-full')).toBeVisible();
  const last = on.locator('.block-head button').last();
  await expect(last).toHaveAttribute('aria-label', 'Exit full screen');
  await page.route(`**/items/${item().id}/**`, (route) => route.fulfill({ status: 500, json: { error: 'It wasn’t saved.' } }));
  await dismiss.click();
  await expect(on.locator('.block-head .err')).toHaveText('It wasn’t saved.');
  await expect(dismiss).toBeVisible();
});

/** What has focus when the person gets there: a choice’s option, a form’s field, a confirm’s button; never Dismiss. */
const ANSWER = { choice: '.chip', form: '.block-body input', confirm: '.block-foot button' };

for (const [kind, answer] of Object.entries(ANSWER)) {
  test(`“Go to it”, where a ${kind} was before it was asked again, lands on its answer`, async ({ page }) => {
    const { rt } = app;
    const { on, item, update, thread } = await asked(page, `Asked again ${kind}`, KINDS[kind].block);
    for (let i = 0; i < 3; i++) arrange.post(rt, thread, { kind: 'user', text: `Message ${i}.` });
    expect((await update({ title: 'Asked again' })).ok).toBe(true);
    await synced(page, app);
    await page.getByRole('button', { name: 'Go to it: Asked again' }).click();
    await expect(on.locator(answer).first()).toBeFocused();
    await expect(on.locator('.dismiss')).toBeVisible();
    expect(item().closed).toBeFalsy();
  });
}
