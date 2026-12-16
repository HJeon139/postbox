// An agent’s row in the sidebar (#1614; designs/architecture/child-sessions.md, “What the person sees”): one line and
// 32 px, its harness’s mark in its ring, in the text’s color, and a second line only for what there is to read.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

const HARNESSES = { 'claude-code': 'Claude Code', codex: 'Codex', 'kiro-cli': 'Kiro CLI', 'antigravity-cli': 'Antigravity CLI' };

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let room;
test.beforeAll(async () => {
  app = await startPostbox('agent-rows');
  const { rt, store } = app;
  const made = Object.keys(HARNESSES).map((backend, i) => {
    const persona = rt.createPersona({ handle: `agent-${i}`, backend: 'mock' });
    store.emit('persona', { ...store.state.personas[persona.id], backend });
    return persona.id;
  });
  room = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title: 'Rows', personaIds: made });
});
test.afterAll(() => app?.stop());
failOnPageErrors(test);

const row = (/** @type {import('@playwright/test').Page} */ page, /** @type {number} */ i) =>
  page.locator(`.rail .agent-row[data-key="${arrange.sessionsIn(app.rt, room.id)[i].id}"]`);

for (const colorScheme of /** @type {const} */ (['dark', 'light']))
  test(`each harness has its own mark, in the text’s color, and its name for who can’t see it (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(`${app.origin}/#/t/${room.id}`);
    await synced(page, app);
    const masks = new Set();
    for (const [i, name] of Object.values(HARNESSES).entries()) {
      await expect(row(page, i).locator('.agent-btn')).toHaveAccessibleName(new RegExp(name));
      const mark = await row(page, i)
        .locator('.harness-mark')
        .evaluate(async (el) => {
          const css = getComputedStyle(el);
          const url = /url\("(.+?)"\)/.exec(css.maskImage)?.[1] ?? '';
          return { url, drawn: (await fetch(url)).ok, color: css.backgroundColor, text: getComputedStyle(document.body).color, border: css.borderTopWidth };
        });
      expect(mark.drawn, `${name}’s file`).toBe(true);
      expect(mark.color).toBe(mark.text);
      expect(mark.border).toBe('0px');
      masks.add(mark.url);
      expect(Math.round(/** @type {any} */ (await row(page, i).boundingBox()).height)).toBe(32);
    }
    expect(masks.size).toBe(4);
  });

test('what a card asks of the person is the row’s second line, and goes with the answer', async ({ page }) => {
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  const [se] = arrange.sessionsIn(app.rt, room.id);
  arrange.setSession(app.rt, se.id, { state: 'needs', needs: { kind: 'permission', itemId: 'it_x', text: `@${se.handle} asks to run npm test` } });
  await expect(row(page, 0).locator('.need-line')).toHaveText('Asks to run npm test');
  arrange.setSession(app.rt, se.id, { state: 'idle', needs: null });
  await expect(row(page, 0).locator('.need-line')).toHaveCount(0);
});
