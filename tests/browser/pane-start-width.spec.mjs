// The right pane’s width until the person chooses one: a third of the window, from 440 to 900 px, for a thread and Work
// alike, following the window as it’s resized; a width they chose wins everywhere, and a double-click on the handle
// forgets it (#2211). pane-width.spec.mjs holds how the pane shares the window, and pane-handle.spec.mjs the handle.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { COL_MIN, fresh, go, measure, paneRoom, THREAD, WORK } from './pane.mjs';
import { failOnPageErrors, settled } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof paneRoom>>} */
let room;
/** The address of a topic thread in another conversation. */
let elsewhere = '';
test.beforeAll(async () => {
  room = await paneRoom('pane-start-width');
  const { rt } = room.app;
  const root = arrange.post(rt, room.ids.other, { kind: 'user', text: 'Which papers cover long-term memory?' });
  elsewhere = `#/t/${room.ids.other}/side/${rt.startTopic(room.ids.other, root.id).threadId}`;
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const handle = (page) => page.locator('.rp-handle');
const thread = () => room.conv(`/side/${room.ids.topic}`);
/** Opens the thread in a window this wide. */
async function openThread(page, width) {
  await fresh(page, room, width);
  await go(page, room, thread());
  await expect(page.locator(THREAD)).toBeVisible();
  await settled(page);
}
const paneAt = async (page) => {
  await settled(page);
  return (await measure(page)).pane;
};

for (const [width, pane] of [
  [1280, 440],
  [1440, 480],
  [1920, 640],
  [3370, 900],
])
  test(`#2211 in a ${width} px window, a thread opens ${pane} px wide`, async ({ page }) => {
    await openThread(page, width);
    expect(await paneAt(page)).toBe(pane);
    await expect(handle(page)).toHaveAttribute('aria-valuenow', String(pane));
  });

test('#2211 a width the person chose holds in every thread, after a reload, and as the window is resized', async ({ page }) => {
  await openThread(page, 1920);
  await handle(page).focus();
  await page.keyboard.press('ArrowRight');
  expect(await paneAt(page), 'a step narrower').toBe(624);
  await go(page, room, elsewhere);
  await expect(page.locator(THREAD)).toBeVisible();
  expect(await paneAt(page), 'in another conversation’s thread').toBe(624);
  await page.reload();
  await expect(page.locator(THREAD)).toBeVisible();
  expect(await paneAt(page), 'after a reload').toBe(624);
  await page.setViewportSize({ width: 3370, height: 800 });
  expect(await paneAt(page), 'in a wider window').toBe(624);
});

test('#2211 a double-click on the handle forgets the chosen width, so the pane follows the window again', async ({ page }) => {
  await openThread(page, 1440);
  await handle(page).focus();
  await page.keyboard.press('End');
  expect(await paneAt(page)).toBe(1440 - COL_MIN);
  await handle(page).dblclick();
  await expect(handle(page)).toHaveAttribute('aria-valuenow', '480');
  expect(await paneAt(page)).toBe(480);
  await page.setViewportSize({ width: 1920, height: 800 });
  expect(await paneAt(page), 'a third of the wider window').toBe(640);
  await page.reload();
  await expect(page.locator(THREAD)).toBeVisible();
  expect(await paneAt(page), 'after a reload').toBe(640);
});

test('#2211 until the person chooses a width, the pane follows a third of the window, also after a click on its handle', async ({ page }) => {
  await openThread(page, 1440);
  // A press that moves nothing isn’t a choice.
  await handle(page).click();
  for (const [width, pane] of [
    [1920, 640],
    [3370, 900],
    [1600, 533],
    [1280, 440],
  ]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await paneAt(page), `at ${width} px`).toBe(pane);
  }
});

test('#2211 where a third would leave the conversation under its minimum, the conversation keeps it', async ({ page }) => {
  await openThread(page, 1024);
  const m = await measure(page);
  expect([m.main, m.pane, m.full]).toEqual([COL_MIN, 1024 - COL_MIN, false]);
  // Too narrow for the window to count as a choice: wider again, the pane takes its third.
  await page.setViewportSize({ width: 1920, height: 800 });
  expect(await paneAt(page)).toBe(640);
});

test('#2211 Work opens at the thread’s width, so switching between them doesn’t move the edge', async ({ page }) => {
  await openThread(page, 1920);
  await page.locator('#work-button').click();
  await expect(page.locator(WORK)).toBeVisible();
  expect(await paneAt(page), 'both open').toBe(640);
  await page.locator(THREAD).getByRole('button', { name: 'Close thread' }).click();
  await expect(page.locator(THREAD)).toHaveCount(0);
  expect(await paneAt(page), 'Work alone').toBe(640);
});
