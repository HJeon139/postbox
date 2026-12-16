// An agent’s row in the sidebar (#1614; designs/architecture/child-sessions.md, “What the person sees”): one line and
// 32 px, its harness’s mark in its ring, in the text’s color, and a second line only for what there is to read.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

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

test('each mark is in the middle of its ring', async ({ page }) => {
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  for (const i of Object.keys(HARNESSES).keys()) {
    const drawn = await row(page, i).evaluate((el) => {
      const middle = (/** @type {string} */ at) => {
        const b = /** @type {Element} */ (el.querySelector(at)).getBoundingClientRect();
        return [b.x + b.width / 2, b.y + b.height / 2];
      };
      const [ring, mark] = [middle('.ring-slot pb-ring svg'), middle('.harness-mark')];
      // An odd width in an even ring starts between two pixels, and is drawn to one side.
      const { x, y } = /** @type {Element} */ (el.querySelector('.harness-mark')).getBoundingClientRect();
      return { off: [mark[0] - ring[0], mark[1] - ring[1]], between: [x % 1, y % 1] };
    });
    expect(drawn, Object.values(HARNESSES)[i]).toEqual({ off: [0, 0], between: [0, 0] });
  }
});

test('with a mark’s file gone, its ring is as it was with nothing in the middle, and the row still names the harness', async ({ page }) => {
  const errors = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/codex.svg'));
  allowPageError(page, /Failed to load resource/);
  await page.route('**/app/marks/codex.svg', (route) => route.abort());
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  await errors;
  const codex = row(page, 1);
  await expect(codex.locator('.agent-btn')).toHaveAccessibleName(/Codex/);
  const ring = codex.locator('.ring-slot');
  await expect(ring.locator('pb-ring svg').first()).toBeVisible();
  const without = await ring.screenshot({ animations: 'disabled' });
  await codex.locator('.harness-mark').evaluate((el) => el.remove());
  expect((await ring.screenshot({ animations: 'disabled' })).equals(without), 'nothing is drawn for the missing mark').toBe(true);
});

test('the row shows the model it’s set to; its state is its ring, and in words for who can’t see that', async ({ page }) => {
  await page.goto(`${app.origin}/#/t/${room.id}`);
  await synced(page, app);
  const [se] = arrange.sessionsIn(app.rt, room.id);
  const shown = row(page, 0).locator('.agent-btn .agent-model');
  await expect(shown).toHaveText(/^ · \S/);
  const model = await shown.textContent();
  for (const state of ['Reading the shelf', 'idle']) {
    arrange.setSession(app.rt, se.id, state === 'idle' ? { state, currentStep: '' } : { state: 'tool', currentStep: state });
    await expect(row(page, 0).locator('.agent-btn')).toHaveAccessibleName(new RegExp(state));
    await expect(row(page, 0).locator('.agent-btn .name > span').first()).toHaveAttribute('title', new RegExp(`^${state}`, 'i'));
    await expect(shown).toHaveText(String(model));
    const box = await row(page, 0).locator('.agent-state').boundingBox();
    expect(box?.width, 'the word itself takes no room').toBeLessThanOrEqual(1);
  }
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
