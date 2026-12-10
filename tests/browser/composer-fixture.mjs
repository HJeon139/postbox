import { expect } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { settled, synced } from './postbox.mjs';

export const LONG = (n) =>
  `Reply ${n}. The observation is the only outside evidence in the loop, so it keeps the plan grounded while the agent reads the results.`;

/** A room long enough to scroll, with one agent. */
export function room(app, title, personaId = arrange.persona(app.rt, 'researcher').id) {
  const { rt, store } = app;
  const project = Object.values(store.state.projects)[0];
  const t = rt.createThread({ projectId: project.id, title, personaIds: [personaId] });
  const [se] = arrange.sessionsIn(rt, t.id);
  for (let i = 1; i <= 24; i++) {
    if (i % 3 === 1) arrange.post(rt, t.id, { kind: 'user', text: `Question ${i}?` });
    else arrange.post(rt, t.id, { kind: 'agent', sessionId: se.id, personaId: se.personaId, handle: se.handle, text: LONG(i), status: 'done' });
  }
  return { t, se };
}

/** How far the newest message’s bottom is above the composer’s top: negative when the composer covers it. */
export const clearance = (page) =>
  page.evaluate(() => {
    const items = document.querySelectorAll('#main .item');
    const last = items[items.length - 1];
    const composer = document.querySelector('.composer');
    return Math.round((composer?.getBoundingClientRect().top ?? 0) - (last?.getBoundingClientRect().bottom ?? 0));
  });
export const composerHeight = (page) => page.locator('.composer').evaluate((c) => Math.round(c.getBoundingClientRect().height));

/** Opens the conversation at the given width, at its end. */
export async function open(app, page, t, width) {
  await page.setViewportSize({ width, height: 800 });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.locator(`.transcript[data-thread="${t.id}"] .item`).first()).toBeVisible();
  await settled(page);
  expect(await clearance(page), 'the newest message starts above the composer').toBeGreaterThanOrEqual(0);
}

/** Types a six-line draft with Shift+Enter, as a person does, and waits for the composer to have grown. */
export async function sixLines(page) {
  const before = await composerHeight(page);
  const input = page.locator('#composer-input');
  await input.click();
  for (let i = 1; i <= 6; i++) {
    await input.pressSequentially(`Line ${i} of the draft`);
    if (i < 6) await input.press('Shift+Enter');
  }
  await expect.poll(() => composerHeight(page), { message: 'the composer to grow with the draft' }).toBeGreaterThan(before + 60);
  await settled(page);
}
